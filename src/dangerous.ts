/**
 * 危険操作（削除・公開切替・キャンセル・発送・個人情報更新）の安全装置。
 *
 * 設計は docs/design-dangerous-ops.md が正本。要点:
 * - グループ別フラグ＋書き込みマスターの両方が有効なときだけ実行できる
 * - confirm:true に加え confirm_target_id の完全一致が必須
 * - 監査ログには時刻・ツール名・グループ・対象ID・結果のみを残す
 *   （個人情報・トークン・リクエスト本文は一切含めない）
 * - 監査証跡は不変（#60）: ファイル追記時は連番 seq と前行ハッシュ prev_hash を
 *   含むハッシュチェーンにし、後からの書き換え・並び替え・末尾切り捨て（アンカー照合）を
 *   verifyAuditChain() で検知できる。追記専用であり、既存行は書き換えない。
 * - ハッシュの正規形（#581）: 新規行は JSON配列（型・境界を保持し "|" 連結のような
 *   フィールド境界衝突が起きない）。検証方針: 旧形式（"|" 連結）の行は移行前の
 *   既存ログ互換のため「新形式の行が現れる前の前半部分」だけ旧形式ハッシュでも
 *   合格とし、新形式の行以降は新形式のみを認める。旧形式行については境界衝突の
 *   余地が残るため、完全には新ファイルへローテーションすること。
 */

import { envFlag } from "./env.js";
import { escapeHiddenChars } from "./injection.js"; // 判定72 隠し文字一覧をinjectionと共通化
import { appendFileSync, chmodSync, closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync, statSync} from "node:fs"; // #368/#569/#663
import { dirname } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createHash, createHmac, randomBytes } from "node:crypto";

export type DangerGroup = "delete" | "publish" | "dispatch_cancel" | "order_personal_update";

export const DANGER_GROUP_ENV: Record<DangerGroup, string> = {
  delete: "BASE_MCP_ENABLE_DELETE",
  publish: "BASE_MCP_ENABLE_PUBLISH",
  dispatch_cancel: "BASE_MCP_ENABLE_DISPATCH_CANCEL",
  order_personal_update: "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE",
};

export const DANGER_GROUP_LABEL: Record<DangerGroup, string> = {
  delete: "削除系",
  publish: "公開切替",
  dispatch_cancel: "キャンセル・発送",
  order_personal_update: "個人情報更新",
};

export interface AuditEntry {
  ts: string;
  tool: string;
  group: DangerGroup;
  target_id: string;
  result: "executed" | "executed_no_body" | "failed" | "unknown" | "intent";
  profile?: string; // #322 多店舗で対象店舗を特定する
}

/** チェーン付き監査行（ファイル保存形式）。 */
export interface ChainedAuditEntry extends AuditEntry {
  seq: number;
  prev_hash: string;
  hash: string;
}

export type AuditLogFn = (entry: AuditEntry) => void | Promise<void>; // #663 非同期監査を許容

const GENESIS_HASH = "0".repeat(64);

/** #581 新正規形: JSON配列。文字列中の "|" や型の違いで衝突しない。profile欠落はnullで区別する。 */
function canonical(entry: AuditEntry, seq: number, prevHash: string): string {
  return JSON.stringify([seq, prevHash, entry.ts, entry.tool, entry.group, entry.target_id, entry.result, entry.profile ?? null]);
}
/** 旧正規形（検証互換のみ。新規行には使わない）。 */
function legacyCanonical(entry: AuditEntry, seq: number, prevHash: string): string {
  return [seq, prevHash, entry.ts, entry.tool, entry.group, entry.target_id, entry.result, entry.profile ?? ""].join("|");
}

/** 判定74: BASE_MCP_AUDIT_HMAC_KEY 設定時はチェーンをHMAC-SHA256にする。
 * ログとアンカーの両方を書き換えられる攻撃者でも、鍵なしでは再計算できない。
 * 未設定時は従来の無鍵SHA-256（互換）。鍵は16文字以上必須（値は表示しない）。
 * 外部アンカー手順は docs/design-dangerous-ops.md を参照。 */
function auditHmacKey(): string | undefined {
  const k = process.env.BASE_MCP_AUDIT_HMAC_KEY;
  if (k === undefined || k === "") return undefined;
  if (k.trim().length < 16) throw new Error("BASE_MCP_AUDIT_HMAC_KEY は16文字以上で設定してください（値は表示しません）。");
  return k;
}
export function auditHash(entry: AuditEntry, seq: number, prevHash: string): string {
  const key = auditHmacKey();
  if (key) return createHmac("sha256", key).update(canonical(entry, seq, prevHash), "utf8").digest("hex");
  return createHash("sha256").update(canonical(entry, seq, prevHash), "utf8").digest("hex");
}
function legacyAuditHash(entry: AuditEntry, seq: number, prevHash: string): string {
  return createHash("sha256").update(legacyCanonical(entry, seq, prevHash), "utf8").digest("hex");
}

const AUDIT_GROUPS = new Set(["delete", "publish", "dispatch_cancel", "order_personal_update"]);
const AUDIT_RESULTS = new Set(["executed", "executed_no_body", "failed", "unknown", "intent"]);
/** #581 行の型・列挙検査。ハッシュが合っても型不正・列挙外は不合格にする。 */
function auditRowTypeError(row: unknown): string | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return "オブジェクトではありません";
  const r = row as Record<string, unknown>;
  if (typeof r.ts !== "string" || !r.ts || Number.isNaN(Date.parse(r.ts))) return "tsが不正です";
  if (typeof r.tool !== "string" || !r.tool) return "toolが不正です";
  if (typeof r.group !== "string" || !AUDIT_GROUPS.has(r.group)) return "groupが列挙外です";
  if (typeof r.target_id !== "string" || !r.target_id) return "target_idが不正です";
  if (typeof r.result !== "string" || !AUDIT_RESULTS.has(r.result)) return "resultが列挙外です";
  if (r.profile !== undefined && (typeof r.profile !== "string" || !r.profile)) return "profileが不正です";
  if (!Number.isInteger(r.seq) || (r.seq as number) < 1) return "seqが不正です";
  if (typeof r.prev_hash !== "string" || !/^[0-9a-f]{64}$/.test(r.prev_hash)) return "prev_hashが不正です";
  if (typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash)) return "hashが不正です";
  return null;
}

/** #863 JSONテキスト中の重複キーを検知する（JSON.parseは後勝ちで重複を隠すため）。
 * 文字列中の構造文字に惑わされず、全階層のオブジェクトで判定する。 */
export function hasDuplicateJsonKeys(text: string): boolean {
  type Frame = { obj: boolean; keys: Set<string>; expectKey: boolean };
  const stack: Frame[] = [];
  let i = 0;
  const readString = (): string | null => {
    // text[i] === '"' 前提。エスケープを解釈した値を返す。
    let j = i + 1;
    while (j < text.length) {
      if (text[j] === "\\") { j += 2; continue; }
      if (text[j] === '"') break;
      j++;
    }
    if (j >= text.length) return null;
    try { const v = JSON.parse(text.slice(i, j + 1)) as unknown; i = j + 1; return typeof v === "string" ? v : null; }
    catch { return null; }
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const str = readString();
      if (str === null) return false; // JSONとして不正な場合はparse側で不合格になる
      const top = stack[stack.length - 1];
      if (top?.obj && top.expectKey) {
        if (top.keys.has(str)) return true;
        top.keys.add(str);
        top.expectKey = false;
      }
      continue;
    }
    if (c === "{") { stack.push({ obj: true, keys: new Set(), expectKey: true }); i++; continue; }
    if (c === "[") { stack.push({ obj: false, keys: new Set(), expectKey: false }); i++; continue; }
    if (c === "}" || c === "]") { stack.pop(); i++; continue; }
    if (c === ",") { const top = stack[stack.length - 1]; if (top?.obj) top.expectKey = true; i++; continue; }
    i++;
  }
  return false;
}
const AUDIT_ROW_FIELDS = new Set(["ts","tool","group","target_id","result","profile","seq","prev_hash","hash"]);
/** #863 アンカー検証: 重複キー・許可外フィールド・型不正を不合格にする。 */
/** 判定74: 通常ファイルだけを読む（FIFO等の特殊ファイルで停止しない）。 */
function readRegularFileSync(path: string): string {
  const st = statSync(path);
  if (!st.isFile()) throw new Error("通常ファイルではありません");
  return readFileSync(path, "utf8");
}
function readAnchor(path: string): { entries: number; hash: string } {
  const anchorPath = `${path}.anchor`;
  const st = statSync(anchorPath);
  if (!st.isFile()) throw new Error("末尾アンカーが通常ファイルではありません"); // 判定74
  if (st.size > 65_536) throw new Error("末尾アンカーが大きすぎます");
  const raw = readFileSync(anchorPath, "utf8");
  if (hasDuplicateJsonKeys(raw)) throw new Error("末尾アンカーに重複キーがあります");
  const anchor = JSON.parse(raw) as Record<string, unknown>;
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) throw new Error("末尾アンカーが不正です");
  if (Object.keys(anchor).some((k) => k !== "entries" && k !== "hash")) throw new Error("末尾アンカーに許可外フィールドがあります");
  if (!Number.isInteger(anchor.entries) || (anchor.entries as number) < 1) throw new Error("末尾アンカーのentriesが不正です");
  if (typeof anchor.hash !== "string" || !/^[0-9a-f]{64}$/.test(anchor.hash)) throw new Error("末尾アンカーのhashが不正です");
  return anchor as { entries: number; hash: string };
}

/** #663 末尾だけを読む（直近行＋アンカー照合用）。全件検証は verifyAuditChain
 * （--verify-audit / 起動時）に委ね、追記経路ではロック内全件検証をしない。 */
function readLastLine(path: string): string | null {
  const st = statSync(path);
  if (!st.isFile()) throw new Error("監査ログが通常ファイルではありません"); // 判定74 FIFOで停止しない
  const size = st.size;
  if (size === 0) return null;
  let chunk = 65_536;
  for (;;) {
    const start = Math.max(0, size - chunk);
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString("utf8").split("\n").filter((l) => l.trim().length > 0);
      if (lines.length > 0 && (start === 0 || lines.length > 1)) return lines[lines.length - 1];
      if (start === 0) return lines.length ? lines[lines.length - 1] : null;
    } finally { closeSync(fd); }
    // 判定60: 末尾行が異常に長いファイルで読み幅を無制限に広げない
    // （verifyAuditChainの1行上限と同程度で打ち切り、不正として扱う）。
    if (chunk >= 2_097_152) throw new Error("監査ログ末尾行が長すぎます");
    chunk *= 4; // 直近行が長い場合は読み幅を広げる
  }
}
interface AuditTail { seq: number; hash: string; empty: boolean }
function readAuditTail(path: string): AuditTail {
  if (!existsSync(path)) return { seq: 0, hash: GENESIS_HASH, empty: true };
  const last = readLastLine(path);
  if (last === null) return { seq: 0, hash: GENESIS_HASH, empty: true };
  if (hasDuplicateJsonKeys(last)) throw new Error("監査ログ末尾行に重複キーがあります"); // #863
  const row = JSON.parse(last) as Partial<ChainedAuditEntry>;
  const typeError = auditRowTypeError(row);
  if (typeError) throw new Error(`監査ログ末尾行が不正です（${typeError}）`);
  if (Object.keys(row).some((k) => !AUDIT_ROW_FIELDS.has(k))) throw new Error("監査ログ末尾行に許可外フィールドがあります"); // #863
  const r = row as ChainedAuditEntry;
  if (r.hash !== auditHash(r, r.seq, r.prev_hash) && (auditHmacKey() || r.hash !== legacyAuditHash(r, r.seq, r.prev_hash))) // 判定74 HMAC時は旧無鍵形式を認めない
    throw new Error("監査ログ末尾行のハッシュが一致しません（書き換えの疑い）");
  return { seq: r.seq, hash: r.hash, empty: false };
}
/** #663 末尾アンカー＋直近行だけの検証（追記・危険操作ゲート用）。 */
function verifyAuditTail(path: string): boolean {
  try {
    const anchorPath = `${path}.anchor`;
    const tail = readAuditTail(path);
    if (tail.empty) return !existsSync(anchorPath);
    if (!existsSync(anchorPath)) return false;
    const anchor = readAnchor(path); // #863 重複キー・許可外フィールドも不合格
    return anchor.entries === tail.seq && anchor.hash === tail.hash;
  } catch { return false; }
}

/**
 * 監査ファイルのチェーンを検証する。書き換え・削除・並び替え・連番の飛びを検知する。
 * 旧形式（チェーンなし）の行が混ざる場合はその行で不合格とする。
 * #867 同期APIのまま、ファイルは64KBずつ読んで行単位で検証する（全件を
 * メモリに載せない）。1行が上限を超える場合も不合格として読み飛ばす。
 * #863 重複キー・許可外フィールド（行・アンカーとも）は不合格。
 */
export function verifyAuditChain(path: string): { ok: boolean; entries: number; error?: string } {
  if (!existsSync(path)) return { ok: false, entries: 0, error: "監査ログファイルが存在しません" }; // #360
  try { if (!statSync(path).isFile()) return { ok: false, entries: 0, error: "監査ログが通常ファイルではありません" }; } catch { return { ok: false, entries: 0, error: "監査ログが読めません" }; } // 判定74
  let prevHash = GENESIS_HASH;
  let seenNewFormat = false; // #581 新形式の行以降は旧形式を認めない
  let entries = 0;
  let error: string | undefined;
  const MAX_LINE = 1_000_000;
  const checkLine = (line: string): void => {
    entries++;
    if (error) return; // 最初の不合格を保持し、件数だけ数え続ける
    const i = entries - 1;
    if (line.length > MAX_LINE) { error = `${i + 1}行目が長すぎます`; return; }
    if (hasDuplicateJsonKeys(line)) { error = `${i + 1}行目に重複キーがあります`; return; } // #863
    let row: ChainedAuditEntry;
    try { row = JSON.parse(line) as ChainedAuditEntry; }
    catch { error = `${i + 1}行目がJSONとして読めません`; return; }
    if (row && typeof row === "object" && Object.keys(row).some((k) => !AUDIT_ROW_FIELDS.has(k))) { error = `${i + 1}行目に許可外フィールドがあります`; return; } // #532/#863
    const typeError = auditRowTypeError(row); // #581 result列挙・profile・型検査
    if (typeError) { error = `${i + 1}行目が不正です（${typeError}）`; return; }
    if (row.seq !== i + 1) { error = `${i + 1}行目の連番が不正です（seq=${row.seq}）`; return; }
    if (row.prev_hash !== prevHash) { error = `${i + 1}行目のprev_hashが前行と一致しません`; return; }
    if (row.hash === auditHash(row, row.seq, row.prev_hash)) {
      seenNewFormat = true;
    } else if (!seenNewFormat && !auditHmacKey() && row.hash === legacyAuditHash(row, row.seq, row.prev_hash)) { // 判定74
      // #581 移行前の旧形式行（前半部分のみ互換）
    } else {
      error = `${i + 1}行目のハッシュが一致しません（書き換えの疑い）`; return;
    }
    prevHash = row.hash;
  };
  const fd = openSync(path, "r");
  try {
    const decoder = new StringDecoder("utf8");
    const buf = Buffer.alloc(65_536);
    let rest = "";
    let discarding = false; // 長すぎる行の読み飛ばし中
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      rest += decoder.write(buf.subarray(0, n));
      let nl: number;
      while ((nl = rest.indexOf("\n")) >= 0) {
        const line = rest.slice(0, nl);
        rest = rest.slice(nl + 1);
        if (discarding) { discarding = false; entries++; continue; }
        // 判定71: 空行の挿入も改竄として不合格にする（末尾改行はrest側で処理）。
        if (line.trim().length === 0) { if (!error) error = `${entries + 1}行目が空行です（空行の挿入の疑い）`; }
        else checkLine(line);
      }
      if (!discarding && rest.length > MAX_LINE) {
        // 改行なしで上限超過: この行を不合格として次の改行まで読み飛ばす
        if (!error) error = `${entries + 1}行目が長すぎます`;
        discarding = true;
        rest = "";
      } else if (discarding) {
        rest = "";
      }
    }
    rest += decoder.end();
    if (discarding) entries++;
    else if (rest.trim().length > 0) checkLine(rest);
  } finally { closeSync(fd); }
  if (error) return { ok: false, entries, error };
  // #314: 末尾アンカー（件数+最終ハッシュ）と照合し、末尾切り捨てを検知する。
  const anchorPath = `${path}.anchor`;
  if (entries === 0) return { ok: false, entries: 0, error: "監査ログが空です（未初期化または全削除の疑い）" }; // #368
  if (!existsSync(anchorPath)) return { ok: false, entries, error: "末尾アンカーがありません（末尾削除・アンカー削除の疑い）" }; // #368
  try {
    const anchor = readAnchor(path); // #863
    if (anchor.entries !== entries || anchor.hash !== prevHash) {
      return { ok: false, entries, error: "末尾アンカーと一致しません（末尾削除・差し替えの疑い）" };
    }
  } catch (e) {
    return { ok: false, entries, error: e instanceof Error && /重複キー|許可外|大きすぎ|不正/.test(e.message) ? e.message : "末尾アンカーが読めません" };
  }
  return { ok: true, entries };
}

/** #693 全件検証結果を (size,mtime) でキャッシュし、中間行改変でも
 * 危険操作ゲート・追記が止まるようにする。追記成功時はキャッシュを更新する。 */
const auditVerifyCache = new Map<string, { key: string; ok: boolean }>();
/** #720 キャッシュ鍵はログ本体＋アンカー両方の実体（ino/ctime含む）。
 * アンカー削除・差し替えや、mtimeを戻した中間行改変で古い合格を再利用しない。 */
function auditCacheKey(path: string): string {
  const part = (q: string) => { try { const st = statSync(q); return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`; } catch { return "absent"; } };
  return `${part(path)}|${part(`${path}.anchor`)}`;
}
function auditFullOk(path: string): boolean {
  if (!existsSync(path)) return verifyAuditTail(path);
  const st = statSync(path);
  const key = auditCacheKey(path);
  const hit = auditVerifyCache.get(path);
  if (hit && hit.key === key) return hit.ok;
  const ok = st.size === 0 ? verifyAuditTail(path) : verifyAuditChain(path).ok;
  auditVerifyCache.set(path, { key: auditCacheKey(path), ok });
  return ok;
}
/** 監査ファイルが追記可能な状態か。#315/#693 fail-closed（全件検証・キャッシュ付き）。 */
export function auditFileHealthy(path: string | undefined): boolean {
  if (!path) return true;
  try { return auditFullOk(path); } catch { return false; }
}
function fsyncDirOf(path: string): void { // #703 電源断時の永続化順序
  try { const dfd = openSync(dirname(path) || ".", "r"); try { fsyncSync(dfd); } finally { closeSync(dfd); } } catch { /* 一部FSでは不可 */ }
}

/** #423/#569/#862 監査ロックの回収・解放。
 * 競合対策: 回収・解放の間だけ「claiming」マーカーを排他作成し、取得側は
 * マーカーがある間は新規ロックを作らない。これにより「旧所有者のロックを
 * renameで移した隙に新所有者が作り、復元先が埋まって現所有者の排他が壊れる」
 * 競合を防ぐ。マーカー保持中に内容を再照合し、想定と違えばrename自体をしない。
 * 万一想定外の内容を移してしまった場合は hard link で復元を繰り返し試み、
 * 復元できない場合は例外にして追記を中止する（孤児claimを残したまま進まない）。 */
export class AuditLockRestoreError extends Error {}
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function markerStale(markerPath: string): boolean {
  try {
    const st = statSync(markerPath);
    const ageMs = Date.now() - st.mtimeMs;
    if (ageMs > 120_000) return true;
    if (ageMs <= 10_000) return false;
    const pid = Number(readRegularFileSync(markerPath).trim().split(":")[0]); // 判定74
    if (!Number.isInteger(pid) || pid <= 0) return true;
    try { process.kill(pid, 0); return false; }
    catch (e) { return (e as NodeJS.ErrnoException).code === "ESRCH"; }
  } catch { return false; }
}
/** staleマーカーの回収（内容照合つき）。回収できたら true。 */
function recoverStaleMarker(markerPath: string): boolean {
  let content: string;
  try { content = readRegularFileSync(markerPath); } catch { return false; } // 判定74
  if (!markerStale(markerPath)) return false;
  const claimed = `${markerPath}.claim.${process.pid}.${randomBytes(8).toString("hex")}`;
  try { renameSync(markerPath, claimed); } catch { return false; }
  let actual: string | null = null;
  try { actual = readRegularFileSync(claimed); } catch { actual = null; } // 判定74
  if (actual === content) { try { unlinkSync(claimed); } catch { /* 既に無い */ } return true; }
  // 想定外＝生きているマーカーを移した。復元できるまで試み、孤児を残さない。
  for (let i = 0; i < 200; i++) {
    try { linkSync(claimed, markerPath); unlinkSync(claimed); return false; }
    catch { sleepSync(10); }
  }
  throw new AuditLockRestoreError(`監査ロックのマーカー復元に失敗しました（${claimed} を手動で ${markerPath} へ戻してください）。追記を中止します。`);
}
/** claimingマーカーを取得する。取得できなければ null（親ディレクトリ無し等）。 */
function acquireClaimMarker(lockPath: string): (() => void) | null {
  const markerPath = `${lockPath}.claiming`;
  const token = `${process.pid}:${randomBytes(12).toString("hex")}`;
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      const fd = openSync(markerPath, "wx", 0o600);
      try { writeFileSync(fd, token, "utf8"); } finally { closeSync(fd); }
      return () => {
        // 自分のマーカーだけを消す（rename＋内容照合。違えば復元する）
        const claimed = `${markerPath}.claim.${process.pid}.${randomBytes(8).toString("hex")}`;
        try { renameSync(markerPath, claimed); } catch { return; }
        let actual: string | null = null;
        try { actual = readRegularFileSync(claimed); } catch { actual = null; } // 判定74
        if (actual === token) { try { unlinkSync(claimed); } catch { /* 既に無い */ } return; }
        for (let i = 0; i < 200; i++) {
          try { linkSync(claimed, markerPath); unlinkSync(claimed); return; }
          catch { sleepSync(10); }
        }
        throw new AuditLockRestoreError(`監査ロックのマーカー復元に失敗しました（${claimed} を手動で ${markerPath} へ戻してください）。追記を中止します。`);
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return null; // 親ディレクトリ無し等
      if (markerStale(markerPath)) recoverStaleMarker(markerPath);
      if (Date.now() > deadline) return null;
      sleepSync(10);
    }
  }
}
export function claimLockFile(lockPath: string, expected: string): boolean {
  const releaseMarker = acquireClaimMarker(lockPath);
  if (!releaseMarker) return false; // マーカー無しでは回収・解放しない（排他を壊さない）
  try {
    // #862 マーカー保持中に再照合し、差し替わっていたらrename自体をしない
    let current: string | null = null;
    try { current = readRegularFileSync(lockPath); } catch { current = null; } // 判定74
    if (current !== expected) return false;
    const claimed = `${lockPath}.claim.${process.pid}.${randomBytes(8).toString("hex")}`;
    try { renameSync(lockPath, claimed); } catch { return false; } // 他者が先に回収/解放した
    let content: string | null = null;
    try { content = readRegularFileSync(claimed); } catch { content = null; } // 判定74
    if (content === expected) { try { unlinkSync(claimed); } catch { /* 既に無い */ } return true; }
    // 想定と違う＝現所有者のロックを移してしまった。復元できるまで試みる
    // （マーカー保持中は取得側が新規ロックを作らないため通常は即復元できる）。
    for (let i = 0; i < 500; i++) {
      try { linkSync(claimed, lockPath); unlinkSync(claimed); return false; }
      catch { sleepSync(10); }
    }
    throw new AuditLockRestoreError(
      `監査ロックの復元に失敗しました（現所有者のロック実体 ${claimed} を手動で ${lockPath} へ戻してください）。` +
      "排他が壊れている可能性があるため追記を中止します。");
  } finally { releaseMarker(); }
}
type AuditLock = { fd: number; token: string; release: () => void };
function tryAcquireAuditLockOnce(lockPath: string, token: string): AuditLock | "retry" {
  // #862 回収・解放中（claimingマーカー有り）は新規ロックを作らない
  const markerPath = `${lockPath}.claiming`;
  if (existsSync(markerPath)) {
    if (markerStale(markerPath)) recoverStaleMarker(markerPath);
    return "retry";
  }
  try {
    const fd = openSync(lockPath, "wx", 0o600); // #498 ロックも本人だけ
    writeFileSync(fd, token, "utf8");
    let released = false;
    return { fd, token, release: () => {
      if (released) return; released = true;
      try { closeSync(fd); } catch { /* 呼び出し側で閉じ済みでもよい */ }
      claimLockFile(lockPath, token); // #569 自分のトークンのときだけ消える
    } };
  } catch {
    // stale所有者（30秒超＋pid死亡/旧形式）だけ回収する。
    // pid再利用で「生きている」判定になっても、監査追記が通常取り得ない
    // 30分を超えたロックは放棄されたものとして回収する（永久に回収不能にしない）。
    try {
      const st = statSync(lockPath);
      const ageMs = Date.now() - st.mtimeMs;
      if (ageMs > 30_000) {
        const owner = readRegularFileSync(lockPath); // 判定74
        const pid = Number(owner.trim().split(":")[0]);
        let stale = ageMs > 30 * 60_000; // stale上限超過はpid生存でも回収
        if (!stale) {
          if (!owner.trim() || !Number.isInteger(pid) || pid <= 0) stale = true;
          else { try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") stale = true; } }
        }
        if (stale) claimLockFile(lockPath, owner); // #569/#862 回収競合でも新所有者を消さない
      }
    } catch (e) {
      if (e instanceof AuditLockRestoreError) throw e; // #862 復元失敗時は追記中止
      /* ロックが消えた等。次回試行で判定する */
    }
    return "retry";
  }
}
const auditLockTimeout = (lockPath?: string) => { // #463 fail-closed維持＋復旧案内
  let detail = "";
  if (lockPath) {
    try {
      const st = statSync(lockPath);
      const ageSec = Math.max(0, Math.round((Date.now() - st.mtimeMs) / 1000));
      const pid = Number(readRegularFileSync(lockPath).trim().split(":")[0]); // 判定74
      detail = `ロックファイル ${lockPath} が約${ageSec}秒前から残っています${Number.isInteger(pid) && pid > 0 ? `（所有pid: ${pid}）` : ""}。` +
        "他の base-mcp-jp プロセスが監査ログへ書き込んでいないことを確認できた場合のみ、このロックファイルを削除して再試行してください" +
        "（pid再利用で所有者が生きているように見える場合も含みます。30分を超えたロックは自動回収します）。";
    } catch { /* ロックが無い＝親ディレクトリ等の問題 */ }
  }
  return new Error(`監査ログのロックを取得できませんでした（親ディレクトリが無い・作成できない場合も期限で終了します）。${detail}`);
};
/** #663 非同期ロック取得。競合時は await sleep で待ち、イベントループを凍結しない。 */
export async function acquireAuditLockAsync(lockPath: string, timeoutMs = 5000): Promise<AuditLock> {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 600_000) throw new Error("監査ロックのタイムアウトが不正です（0〜600000msの有限値で指定してください）。"); // 判定76 NaNで無限待ちしない
  const token = `${process.pid}:${randomBytes(12).toString("hex")}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const got = tryAcquireAuditLockOnce(lockPath, token);
    if (got !== "retry") return got;
    if (Date.now() > deadline) throw auditLockTimeout(lockPath);
    await new Promise((r) => setTimeout(r, 10)); // #663 spinしない
    if (Date.now() > deadline) throw auditLockTimeout(lockPath);
  }
}
/** 同期版（互換用）。競合待ちは Atomics.wait でCPUを回さないが、呼び出しスレッドは止まる。
 * 通常経路（defaultAuditLog）は非同期版を使う。 */
export function acquireAuditLock(lockPath: string, timeoutMs = 5000): AuditLock {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 600_000) throw new Error("監査ロックのタイムアウトが不正です（0〜600000msの有限値で指定してください）。"); // 判定76 NaNで無限待ちしない
  const token = `${process.pid}:${randomBytes(12).toString("hex")}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const got = tryAcquireAuditLockOnce(lockPath, token);
    if (got !== "retry") return got;
    if (Date.now() > deadline) throw auditLockTimeout(lockPath);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); // #663 busy-spin廃止
    if (Date.now() > deadline) throw auditLockTimeout(lockPath);
  }
}

/**
 * 既定の監査ログ出力。BASE_MCP_AUDIT_LOG があればハッシュチェーン付きで
 * ファイルへ追記のみ行い、無ければ標準エラーへ出す（チェーンなし）。
 * ファイルへ書けない場合は標準エラーへ落とす（監査記録自体は失わない）。
 */
function appendAuditEntry(entry: AuditEntry, path: string, lock: AuditLock): void {
  const fd = lock.fd;
  try {
    // #867 ロック内は末尾照合のみ（全件検証はロック取得前に実施済み）
    if (!verifyAuditTail(path)) throw new Error("監査ログ末尾検証に失敗しました（アンカー欠落・末尾削除・改変の疑い）。追記しません。");
    const tail = readAuditTail(path); // 破損時は例外（#315）
    const seq = tail.seq + 1;
    const chained: ChainedAuditEntry = {
      ...entry, seq, prev_hash: tail.hash, hash: auditHash(entry, seq, tail.hash),
    };
    if (existsSync(path) && !statSync(path).isFile()) throw new Error("監査ログが通常ファイルではありません。追記しません。"); // 判定74 FIFOで停止しない
    { const afd=openSync(path,"a",0o600); try{ writeFileSync(afd,`${JSON.stringify(chained)}\n`,"utf8"); fsyncSync(afd); } finally{ closeSync(afd); } fsyncDirOf(path); // #703
    try{ chmodSync(path,0o600); }catch{ /* 既存ファイルの権限是正失敗は追記自体を止めない */ } } // #498 監査ファイルは0600
    const anchorTmp = `${path}.anchor.tmp.${process.pid}.${randomBytes(6).toString("hex")}`; // #423 一意化（並行時の衝突防止）
    { const tfd=openSync(anchorTmp,"w",0o600); try{ writeFileSync(tfd, JSON.stringify({ entries: seq, hash: chained.hash }), "utf8"); fsyncSync(tfd); } finally{ closeSync(tfd); } renameSync(anchorTmp,`${path}.anchor`); fsyncDirOf(path); auditVerifyCache.set(path,{key:auditCacheKey(path),ok:true}); } // #314/#368/#498/#693/#703/#720
  } finally {
    closeSync(fd);
    lock.release(); // #423 自分のトークンのロックだけ削除
  }
}
export function defaultAuditLog(entry: AuditEntry): Promise<void> { // #663 非同期化（競合時のみawait sleep）
  const typeError = auditRowTypeError({ ...entry, seq: 1, prev_hash: GENESIS_HASH, hash: GENESIS_HASH }); // #581 不正行を書かない
  if (typeError) throw new Error(`監査ログ行が不正なため記録しません（${typeError}）。`);
  // #863 許可外フィールドを持つ行は書かない（書くと検証不合格のログになる）
  const entryFields = new Set(["ts","tool","group","target_id","result","profile"]);
  if (Object.keys(entry).some((k) => !entryFields.has(k))) throw new Error("監査ログ行に許可外フィールドがあるため記録しません。");
  // 判定76: 過大な行を書くと検証上限を超えて監査ログ自体が壊れるため、書く前に止める
  if (entry.ts.length > 64 || entry.tool.length > 128 || entry.target_id.length > 1024 || (entry.profile !== undefined && entry.profile.length > 128))
    throw new Error("監査ログ行のフィールドが長すぎるため記録しません。");
  const path = process.env.BASE_MCP_AUDIT_LOG;
  if (path) {
    // #867 全件検証はロック取得前に行う（中間行改変でも追記を止める #693。
    // ロック内は末尾照合のみに限定し、ロック保持時間を全件走査で伸ばさない）
    // 他プロセスの追記途中（行追記済み・アンカー未更新）を改変と誤判定しないよう、
    // ロックが存在する間だけ短時間再検証する。
    const preDeadline = Date.now() + 1000;
    while (!auditFullOk(path)) {
      if (!existsSync(`${path}.lock`) || Date.now() > preDeadline)
        throw new Error("監査ログ検証に失敗しました（中間行改変・アンカー欠落・末尾削除の疑い）。追記しません。");
      sleepSync(10);
    }
    // #313: 多重プロセス排他（ロックファイル）。取得できない場合は例外にし、
    // 呼び出し側でfail-closedにする（stderrへ黙って落とさない）。
    const lockPath = `${path}.lock`;
    const token = `${process.pid}:${randomBytes(12).toString("hex")}`;
    const got = tryAcquireAuditLockOnce(lockPath, token); // #663 競合なしは同期完了（従来互換）
    if (got !== "retry") { appendAuditEntry(entry, path, got); return Promise.resolve(); }
    return (async () => { // #663 競合時はイベントループを止めずに待つ
      const lock = await acquireAuditLockAsync(lockPath);
      appendAuditEntry(entry, path, lock);
    })();
  }
  console.error(`[base-mcp-jp audit] ${JSON.stringify(entry)}`);
  return Promise.resolve();
}

/**
 * 実行可否の判定。実行できない場合は理由文を返す。実行できる場合は null。
 * dry-run（confirm なし）は呼び出し側で先に処理する想定で、ここでは
 * フラグと対象ID一致だけを見る。
 */
export function dangerGate(
  group: DangerGroup,
  writeEnabled: boolean,
  env: NodeJS.ProcessEnv,
  targetId: string,
  confirmTargetId: string | undefined,
): string | null {
  // 判定70: 未知グループ・空対象IDはフラグ有効でも実行側へ倒さない（JS直接呼び出し含む）
  if (!Object.prototype.hasOwnProperty.call(DANGER_GROUP_ENV, group)) return "実行しませんでした。危険操作グループが不正です。"; // 判定71 constructor/toString等のプロトタイプ由来キーも不正として扱う
  if (typeof targetId !== "string" || targetId.trim() === "") return "実行しませんでした。対象IDが空のため実行できません。対象IDを正確に指定してください。";
  const envName = DANGER_GROUP_ENV[group];
  if (!writeEnabled || !envFlag(env[envName])) {
    return (
      `実行しませんでした。${DANGER_GROUP_LABEL[group]}は既定で無効です。` +
      `実行するには環境変数 BASE_MCP_ENABLE_WRITE=1 と ${envName}=1 の両方を設定してください。`
    );
  }
  if (confirmTargetId === undefined || confirmTargetId !== targetId) {
    return (
      `実行しませんでした。対象IDの明示一致確認が必要です。` +
      // 判定66 対象ID内の改行・引用符で表示を偽装させない／判定67 双方向制御・行区切り・ゼロ幅も\uXXXXへ逃がす
      `confirm_target_id に ${escapeHiddenChars(JSON.stringify(targetId))} を正確に指定してください` + // 判定72 隠し文字はinjection HIDDEN_REと共通の一覧で逃がす（旧判定68） 不可視フィラー・異体字セレクタ・タグ文字も逃がす
      `（現在: ${confirmTargetId === undefined ? "未指定" : "不一致"}）。` // 判定65 入力値を再掲しない
    );
  }
  return null;
}
