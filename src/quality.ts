/** 外部評価（2026-12-13）対応 #71-81: 品質・効率・信頼性。 */
import { firstIdKey } from "./values.js";
import { createHash } from "node:crypto"; // 判定74 退避墓標キーは固定長ハッシュで保持する
export class TtlCache<V> {
  private m = new Map<string, { v: V; exp: number; bytes: number }>();
  private totalBytes = 0;
  hits = 0; misses = 0;
  /** 件数上限（#92）に加えバイト上限（#596）。超過時は古いものから落とす。
   * サイズはJSON文字列長×2（UTF-16目安）で概算する。単体で上限を超える値は保持しない。 */
  constructor(private ttlMs = 60_000, private now = Date.now, private maxEntries = 500, private maxBytes = 8 * 1024 * 1024) {
    if (!Number.isFinite(ttlMs) || ttlMs < 0) this.ttlMs = 60_000; // #727 NaN/Infinityで無制限化しない
    if (!Number.isFinite(maxEntries) || maxEntries < 0) this.maxEntries = 500;
    if (!Number.isFinite(maxBytes) || maxBytes < 1) this.maxBytes = 8 * 1024 * 1024;
  }
  private estimateBytes(k: string, v: V): number {
    let body: number;
    try { body = (JSON.stringify(v) ?? "").length; } catch { body = 1024; }
    return (k.length + body) * 2 + 64;
  }
  private drop(k: string) {
    const e = this.m.get(k);
    if (e) { this.totalBytes -= e.bytes; this.m.delete(k); }
  }
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e || e.exp <= this.now()) { this.misses++; this.drop(k); return undefined; }
    this.hits++; return e.v;
  }
  set(k: string, v: V, ttlMs = this.ttlMs) {
    this.drop(k); // 更新時は最新として扱う
    const bytes = this.estimateBytes(k, v);
    if (bytes > this.maxBytes || this.maxEntries <= 0) return; // #596 巨大応答でメモリを圧迫しない
    this.m.set(k, { v, exp: this.now() + ttlMs, bytes });
    this.totalBytes += bytes;
    while (this.m.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.m.keys().next().value;
      if (oldest === undefined) break;
      this.drop(oldest);
    }
  }
  clear() { this.m.clear(); this.totalBytes = 0; }
  stats() { const n=this.hits+this.misses; return { hits: this.hits, misses: this.misses, size: this.m.size, bytes: this.totalBytes, max_bytes: this.maxBytes, hit_rate: n?+(this.hits/n).toFixed(4):0 }; } // #530/#596
}
/** プレビュー束縛（#589/#590）: 内容ハッシュ＋対象状態指紋を上限・TTL付きで保持する。
 * 期限切れエントリは take() で「expired」として返し、呼び出し側が再プレビューを要求できる
 * （黙って消すと未プレビューと区別できず、有効期限が無効化されるため）。 */
export interface PreviewBinding { hash: string; state?: string; expiresAt: number; tombstone?: boolean; inflight?: boolean; completed?: boolean } // 判定74 completed=実行完了（別内容confirmは妨げない） // 判定74 inflight=confirm実行中の占有印
export class PreviewBindingStore {
  private m = new Map<string, PreviewBinding>();
  /** 判定64: 上限超過で押し出された期限内墓標の退避先（key→期限）。
   * 通常プレビューの上限（m）は維持しつつ、期限内墓標が消えて
   * confirmが「束縛なし」で素通りしないよう再プレビュー必須を保つ。
   * 期限切れ分は退避時に回収する。 */
  private tombstoneOverflow = new Map<string, number>();
  /** 判定75: ハッシュ分離キー（basePk:内容ハッシュ）の退避分は接頭辞ハッシュでも
   * 索引し、別内容confirmが hasOtherBinding で検知できるようにする。 */
  private overflowPrefixes = new Map<string, number>();
  /** 判定74: 退避墓標の上限（無制限に増やさない）。キーはSHA-256固定長で保持し、
   * 上限超過時は最古から落とす（その分だけ再プレビュー必須が解けるトレードオフを
   * メモリ枯渇より優先する。上限は通常上限の20倍・最低1000件）。 */
  private get maxOverflow() { return Math.max(1000, this.maxEntries * 20); }
  private overflowKey(key: string): string {
    return createHash("sha256").update(key, "utf8").digest("hex");
  }
  private putOverflow(key: string, expiresAt: number): void {
    const now = this.now();
    for (const [k, exp] of this.tombstoneOverflow) if (exp <= now) this.tombstoneOverflow.delete(k);
    const ok = this.overflowKey(key);
    this.tombstoneOverflow.delete(ok);
    this.tombstoneOverflow.set(ok, expiresAt);
    while (this.tombstoneOverflow.size > this.maxOverflow) {
      const oldest = this.tombstoneOverflow.keys().next().value;
      if (oldest === undefined) break;
      this.tombstoneOverflow.delete(oldest);
    }
    const prefix = /^(.*):[0-9a-f]{64}$/.exec(key)?.[1];
    if (prefix !== undefined) {
      for (const [k, exp] of this.overflowPrefixes) if (exp <= now) this.overflowPrefixes.delete(k);
      const pk = this.overflowKey(prefix);
      const cur = this.overflowPrefixes.get(pk);
      if (cur === undefined || expiresAt > cur) { this.overflowPrefixes.delete(pk); this.overflowPrefixes.set(pk, expiresAt); }
      while (this.overflowPrefixes.size > this.maxOverflow) {
        const oldest = this.overflowPrefixes.keys().next().value;
        if (oldest === undefined) break;
        this.overflowPrefixes.delete(oldest);
      }
    }
  }
  private hasOverflow(key: string): boolean {
    const exp = this.tombstoneOverflow.get(this.overflowKey(key));
    return exp !== undefined && exp > this.now();
  }
  constructor(private maxEntries = 500, private ttlMs = 10 * 60_000, private now: () => number = Date.now) {
    if (!Number.isFinite(maxEntries) || maxEntries < 1) this.maxEntries = 500; // #782 不正上限で無制限化しない
    if (!Number.isFinite(ttlMs) || ttlMs < 0) this.ttlMs = 10 * 60_000;
  }
  get size() { return this.m.size; }
  private evict(protectKey?: string) { // #694/#782 上限を実効化しつつ墓標の意味を守る
    while (this.m.size > this.maxEntries) {
      const now = this.now();
      // 優先順: 期限切れ墓標の回収 → 有効な束縛の最古（#694 期限内墓標を守る）
      // → 期限切れ束縛 → 墓標の最古。直近に書いたキー（protectKey）は押し出さない
      // （墓標で上限が埋まっても新規プレビューが消えて take=none にならない）。
      const pick = (pred: (v: PreviewBinding) => boolean) => {
        for (const [k, v] of this.m) if (k !== protectKey && pred(v)) return k;
        return undefined;
      };
      // 判定75: 期限切れ（墓標・束縛とも）を最優先で回収し、有効な束縛・墓標は
      // 最後に押し出す。有効な束縛を押し出す場合は退避墓標へ移し、confirmが
      // 「束縛なし（none）」で素通りせず再プレビュー必須になるようにする。
      const victim =
        pick((v) => !v.inflight && v.expiresAt <= now) ??
        pick((v) => !v.tombstone && !v.inflight && v.expiresAt > now) ??
        pick((v) => !!v.tombstone && !v.inflight && v.expiresAt > now) ??
        pick((v) => !!v.inflight && v.expiresAt <= now) ??
        pick((v) => !!v.inflight); // 判定74 実行中占有は最後に押し出し、退避墓標で二重実行を防ぐ
      if (victim === undefined) break; // 保護キーだけが残る場合（上限1未満等）は無限ループしない
      const evicted = this.m.get(victim);
      // 判定64/75: 期限内の墓標・有効束縛・実行中占有は消さず退避する
      // （期限切れ分は従来どおり回収。退避先では take が tombstone を返す）。
      if (evicted && evicted.expiresAt > now) {
        this.putOverflow(victim, evicted.expiresAt); // 判定74 上限付き・固定長キー
      }
      this.m.delete(victim);
    }
  }
  set(key: string, hash: string): number {
    const cur = this.m.get(key);
    if (cur?.inflight && cur.expiresAt > this.now()) return cur.expiresAt; // 判定74 実行中占有を新規プレビューで消さない
    this.m.delete(key); // #659 新規プレビューで墓標を解除する
    this.tombstoneOverflow.delete(this.overflowKey(key)); // 判定64/74 退避墓標も再プレビューで解除
    const expiresAt = this.now() + this.ttlMs;
    this.m.set(key, { hash, expiresAt });
    this.evict(key); // #782
    return expiresAt;
  }
  attachState(key: string, state: string): boolean {
    const e = this.m.get(key);
    if (!e || e.tombstone || e.inflight) return false; // 判定74 実行中占有へ状態を付けない
    if (e.expiresAt <= this.now()) { e.tombstone = true; return false; } // #659 期限切れは墓標化
    e.state = state;
    return true;
  }
  /** #659 失敗したconfirm（内容不一致・状態変化）の墓標を残す。
   * 墓標がある間は再送confirmを「未プレビュー（none）」と区別して止め、
   * 再プレビュー（set）を必須にする。 */
  tombstone(key: string, binding?: PreviewBinding): void {
    const e = binding ?? this.m.get(key);
    this.m.delete(key);
    this.tombstoneOverflow.delete(this.overflowKey(key)); // 判定64/74 本体側の墓標が正
    this.m.set(key, { hash: "", expiresAt: e?.expiresAt ?? this.now() + this.ttlMs, tombstone: true }); // 判定64 束縛なし墓標もTTL内は保持 // #727 墓標に内容ハッシュ・状態指紋を残さない（再プレビュー必須の印だけ）
    this.evict(key); // #782
  }
  /** 束縛を期限・状態そのままで戻す（書き込み無効で実行されなかった不一致時）。 */
  restore(key: string, binding: PreviewBinding): void {
    this.m.delete(key);
    this.tombstoneOverflow.delete(this.overflowKey(key)); // 判定64/74
    this.m.set(key, binding);
    this.evict(key); // #782
  }
  /** ゲートで止まり実行されなかったconfirmの束縛を戻す。ただし実行中に
   * 新しいプレビュー／墓標が同じキーへ入っていたら上書きしない。 */
  restoreIfAbsent(key: string, binding: PreviewBinding): boolean {
    if (this.hasOverflow(key)) return false; // 判定64/74 退避墓標を束縛で上書きしない
    const cur = this.m.get(key);
    if (cur && !(cur.inflight && cur.hash === binding.hash)) return false; // 判定74 実行中占有は自分の束縛復元だけ許可
    this.m.set(key, binding);
    this.evict(key);
    return true;
  }
  /** ハンドラ例外等で実行有無が確定しないconfirmを墓標化する（再プレビュー必須）。
   * 既に新しい束縛／墓標がある場合は上書きしない。 */
  tombstoneIfAbsent(key: string, binding?: PreviewBinding): boolean {
    if (this.hasOverflow(key)) return false; // 判定64/74 既に退避墓標あり
    const cur = this.m.get(key);
    if (cur && !cur.inflight) return false; // 判定74 実行中占有は墓標化で置き換える
    this.tombstone(key, binding);
    return true;
  }
  /** 同一対象（prefix）で別内容のプレビュー束縛／墓標が残っているか。
   * 内容ハッシュでキーを分離したとき、未プレビュー内容のconfirmが
   * 「束縛なし」として素通りしないための照合用。 */
  /** 判定74: 実行完了を墓標化する（同一confirm再送は止めるが、別内容の
   * confirmは妨げない）。 */
  completeIfAbsent(key: string, binding?: PreviewBinding): boolean {
    if (this.hasOverflow(key)) return false;
    const cur = this.m.get(key);
    if (cur && !cur.inflight) return false;
    this.m.delete(key);
    this.tombstoneOverflow.delete(this.overflowKey(key));
    this.m.set(key, { hash: binding?.hash ?? "", expiresAt: binding?.expiresAt ?? this.now() + this.ttlMs, tombstone: true, completed: true });
    this.evict(key);
    return true;
  }
  hasOtherBinding(prefix: string, exceptKey: string): boolean {
    for (const [k, v] of this.m) if (k !== exceptKey && k.startsWith(prefix) && !v.completed) return true; // 判定74 完了墓標は別内容を妨げない
    // 判定75: 退避分も接頭辞ハッシュ索引で照合する（有効束縛の押し出しで
    // 別内容confirmが「束縛なし」として素通りしない）。
    const base = prefix.endsWith(":") ? prefix.slice(0, -1) : prefix;
    const exp = this.overflowPrefixes.get(this.overflowKey(base));
    return exp !== undefined && exp > this.now();
  }
  /** 内容不一致confirmで同一対象の他プレビュー束縛を墓標化する（#659の意味を保つ）。 */
  tombstoneOthers(prefix: string, exceptKey: string): void {
    for (const k of [...this.m.keys()]) {
      if (k === exceptKey || !k.startsWith(prefix)) continue;
      const e = this.m.get(k);
      if (e && !e.tombstone && !e.inflight) this.tombstone(k, e); // 判定74 実行中占有は消さない
    }
  }
  take(key: string, expectedHash?: string): { status: "none" } | { status: "expired"; binding: PreviewBinding } | { status: "tombstone"; binding: PreviewBinding } | { status: "ok"; binding: PreviewBinding } {
    const e = this.m.get(key);
    if (!e) {
      const overflowExp = this.tombstoneOverflow.get(this.overflowKey(key)); // 判定64/74 押し出された期限内墓標も再プレビュー必須
      if (overflowExp !== undefined && overflowExp > this.now()) return { status: "tombstone", binding: { hash: "", expiresAt: overflowExp, tombstone: true } };
      return { status: "none" };
    }
    if (e.completed && expectedHash !== undefined && e.hash !== expectedHash) {
      this.m.delete(key); // 判定74 完了墓標は別内容confirmを妨げない
      return { status: "none" };
    }
    if (e.inflight) return { status: "tombstone", binding: e }; // 判定74 並行confirmの二重実行を止める
    if (e.tombstone) return { status: "tombstone", binding: e }; // #659 再送で迂回できない
    if (e.expiresAt <= this.now()) { e.tombstone = true; return { status: "expired", binding: e }; }
    // 判定74: 束縛を取り出す代わりに実行中占有印を残す。並行する同一confirmが
    // 「束縛なし（none）」として素通りして二重実行するのを防ぐ。精算時に
    // restoreIfAbsent（ゲート停止）／tombstoneIfAbsent（失敗・成功後）で置き換わる。
    const binding = { ...e };
    this.m.set(key, { hash: e.hash, expiresAt: e.expiresAt, inflight: true });
    return { status: "ok", binding };
  }
}
/** 鮮度重要（注文・在庫含む商品一覧）は短く、カテゴリ等は長く。 */
export function cacheTtlForPath(path: string): number {
  if (path.startsWith("/api/item_categories") || path.startsWith("/api/user")) return 300_000;
  if (path.startsWith("/api/items")) return 30_000;
  return 0; // orders等はキャッシュしない
}
export function pickFields(value: unknown, fields?: string[], depth = 0): unknown {
  if (!fields?.length) return value;
  if (depth > 50) return "***"; // #726
  if (Array.isArray(value)) return value.map((v) => pickFields(v, fields, depth + 1));
  if (value && typeof value === "object") {
    const o: Record<string, unknown> = {};
    for (const f of fields) if (Object.prototype.hasOwnProperty.call(value, f)) { // #726 継承プロパティ（constructor等）を拾わない
      const v = (value as Record<string, unknown>)[f];
      if (f === "__proto__") Object.defineProperty(o, f, { value: v, enumerable: true, configurable: true, writable: true });
      else o[f] = v;
    }
    return o;
  }
  return value;
}
/** 前回との差分（idキー配列・オブジェクト）。 */
export function diffValues(prev: unknown, next: unknown): unknown {
  // 判定68 キー順だけの違いを変更にしない（安定化して比較する）
  // 判定69 undefined/NaN/BigInt/Date/Map/SetをJSON化で消したり例外にしたりしない（型タグ付きで比較）
  const stable = (v: unknown, depth = 0): unknown => depth > 50 ? "***"
    : v === undefined ? ["__undefined__"]
    : typeof v === "bigint" ? ["__bigint__", v.toString()]
    : typeof v === "symbol" ? ["__symbol__", v.description ?? ""] // 判定76 JSON化で消して欠落と衝突させない
    : typeof v === "function" ? ["__function__", (v as any).name ?? ""] // 判定76
    : typeof v === "number" && Number.isNaN(v) ? ["__nan__"]
    : typeof v === "number" && !Number.isFinite(v) ? ["__inf__", v > 0 ? 1 : -1] // 判定76 Infinityをnullと衝突させない
    : v instanceof RegExp ? ["__regexp__", String(v)] // 判定76 {}に潰さない
    : v instanceof Error ? ["__error__", v.name, v.message] // 判定76
    : v instanceof Date ? ["__date__", Number.isNaN(v.getTime()) ? null : v.toISOString()]
    : v instanceof Map ? ["__map__", [...v.entries()].map(([k, x]) => [stable(k, depth + 1), stable(x, depth + 1)])]
    : v instanceof Set ? ["__set__", [...v.values()].map((x) => stable(x, depth + 1))]
    : typeof v === "string" ? ["__str__", v]
    : typeof v === "number" && Object.is(v, -0) ? ["__negzero__"]
    : Array.isArray(v) ? v.map((x) => stable(x, depth + 1))
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as Record<string, unknown>)[k], depth + 1)]))
    : v;
  const canon = (v: unknown) => JSON.stringify(stable(v));
  if (canon(prev) === canon(next)) return { unchanged: true };
  if (Array.isArray(prev) && Array.isArray(next)) {
    // 判定67 空白・無効な id で item_id を隠さず、同一IDの重複行も
    // マルチセットで比較する（重複行の増減を Map で潰して見落とさない）
    const key = (x: unknown) => {
      const o = x as { id?: unknown; item_id?: unknown } | null;
      return firstIdKey(o?.id, o?.item_id) ?? canon(x); // 判定69 BigInt行でも例外にしない
    };
    const group = (arr: unknown[]) => {
      const m = new Map<string, unknown[]>();
      for (const x of arr) { const k = key(x); const a = m.get(k) ?? []; a.push(x); m.set(k, a); }
      return m;
    };
    const pm = group(prev), nm = group(next);
    const added: unknown[] = [], changed: unknown[] = [], removed_ids: string[] = [];
    for (const k of new Set([...nm.keys(), ...pm.keys()])) {
      const ps = [...(pm.get(k) ?? [])], ns = [...(nm.get(k) ?? [])];
      // 完全一致を先に相殺し、残りを changed、過剰分を added / removed_ids へ
      for (let i = ns.length - 1; i >= 0; i--) {
        const j = ps.findIndex((x) => canon(x) === canon(ns[i]));
        if (j >= 0) { ps.splice(j, 1); ns.splice(i, 1); }
      }
      const pairs = Math.min(ps.length, ns.length);
      changed.push(...ns.slice(0, pairs));
      added.push(...ns.slice(pairs));
      for (let i = pairs; i < ps.length; i++) removed_ids.push(k);
    }
    return { added, removed_ids, changed };
  }
  if (prev && next && typeof prev === "object" && typeof next === "object") {
    const o: Record<string, unknown> = {};
    const removedKeys: string[] = [];
    for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      if (!(k in (next as Record<string, unknown>))) { removedKeys.push(k); continue; } // 判定68 削除キーをundefinedで消さない
      if (canon((prev as Record<string, unknown>)[k]) !== canon((next as Record<string, unknown>)[k]))
        o[k] = (next as Record<string, unknown>)[k];
    }
    if (removedKeys.length) o.__removed_keys = removedKeys.sort();
    return o;
  }
  return { before: prev, after: next };
}
export interface Metrics { requests: number; errors: number; retries: number; total_ms: number; by_status: Record<string, number>; }
export const newMetrics = (): Metrics => ({ requests: 0, errors: 0, retries: 0, total_ms: 0, by_status: {} });
export function metricsSummary(m: Metrics) {
  return { ...m, avg_ms: m.requests ? Math.round(m.total_ms / m.requests) : 0, error_rate: m.requests ? +(m.errors / m.requests).toFixed(4) : 0 };
}
/** 構造化レスポンス統一エンベロープ。 */
export const envelope = (data: unknown, meta: Record<string, unknown> = {}) => ({ ok: true, data, meta });
/** 一括操作の部分成功を明示（途中失敗でも成功分を捨てない）。 */
export async function runBulk<T>(items: T[], fn: (item: T, i: number) => Promise<unknown>) {
  const results: Array<{ index: number; ok: boolean; result?: unknown; error?: string }> = [];
  for (let i = 0; i < items.length; i++) {
    try { results.push({ index: i, ok: true, result: await fn(items[i], i) }); }
    catch (e) { results.push({ index: i, ok: false, error: e instanceof Error ? e.message : String(e) }); }
  }
  const succeeded = results.filter((r) => r.ok).length;
  return { total: items.length, succeeded, failed: items.length - succeeded, partial: succeeded > 0 && succeeded < items.length, results };
}
const TOOL_HINTS: Array<[RegExp, string[]]> = [
  [/売上|sales/, ["sales_summary", "sales_report", "best_sellers", "order_value_distribution"]],
  [/送料/, ["shipping_fee_analysis"]],
  [/まとめ買い|点数/, ["order_item_count_distribution"]],
  [/未発送|発送|注文/, ["search_orders", "notify_undispatched", "get_order"]],
  [/在庫|売り切れ/, ["low_stock_items", "list_items", "bulk_update_stock"]],
  [/商品.*(説明|コピー|文章)/, ["suggest_item_copy", "get_item"]],
  [/価格|値段/, ["suggest_price", "competitor_price_check"]],
  [/改善|分析|インサイト/, ["shop_insights", "shop_overview", "category_insights"]],
  [/カテゴリ/, ["list_categories", "category_insights"]],
  [/書き出し|バックアップ|移行|棚卸し|CSV/, ["export_catalog", "validate_item_csv"]],
  [/複製|コピー|クローン/, ["clone_item_draft", "create_item_draft"]],
  [/入荷|在庫.*(増|減|調整)/, ["adjust_stock", "update_stock", "low_stock_items"]],
  [/最新.*(取得|状態)|キャッシュ/, ["clear_cache", "shop_overview"]],
  [/顧客|リピート/, ["customer_insights", "dormant_customers"]],
  [/需要予測|発注.*(量|数)|欠品.*予測/, ["demand_forecast_plan", "reorder_suggestions"]],
  [/価格階段|価格帯.*設計|松竹梅/, ["price_ladder_plan", "assortment_gap_plan"]],
  [/LTV|生涯価値|上位顧客.*集中/, ["customer_ltv_plan", "revenue_concentration_plan"]],
  [/季節|ピーク月/, ["seasonal_item_plan", "seasonal_forecast"]],
  [/SLA|発送.*(日数|遅れ|所要)/, ["fulfillment_sla_plan", "fulfillment_aging"]],
  [/損益分岐|キャンペーン.*費用/, ["campaign_roi_plan"]],
  [/送料無料.*ライン|無料ライン/, ["free_shipping_threshold_plan"]],
  [/作業キュー|優先順位.*作業|今日.*やること/, ["work_queue_plan"]],
  [/セット販売|同時購入|バンドル/, ["bundle_candidate_plan"]],
  [/発売準備|公開.*準備.*チェック/, ["launch_readiness_checklist"]],
];
export function recommendTools(query: string): string[] {
  const out: string[] = [];
  for (const [re, tools] of TOOL_HINTS) if (re.test(query)) for (const t of tools) if (!out.includes(t)) out.push(t);
  return out.length ? out : ["shop_overview", "get_shop", "shop_insights"];
}
/** 指数バックオフ＋ジッター（Retry-After優先は呼び出し側）。 */
export function backoffMs(attempt: number, rand = Math.random): number {
  return Math.min(30_000, 500 * 2 ** attempt) + Math.floor(rand() * 250);
}
