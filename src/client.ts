/**
 * BASE API v2 クライアント（読み取り専用）。
 *
 * - Personal Access Token は環境変数 BASE_ACCESS_TOKEN から読む。
 *   トークンの値をログ・エラー・戻り値に含めることは絶対にしない。
 * - 2027年1月からのレート制限（ショップ単位60リクエスト/分）を見越し、
 *   クライアント側で最小間隔を空け、429 は Retry-After を尊重して再試行する。
 */

import { TtlCache, cacheTtlForPath, newMetrics, metricsSummary, backoffMs, type Metrics } from "./quality.js";
import { envDisabled } from "./env.js";
import { scrubSecretText, FREE_EMAIL_RE } from "./masking.js"; // 判定77 メール判定を統一
import { readFileSync, statSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";
const abortCtx=new AsyncLocalStorage<AbortSignal>();
export function runWithAbortSignal<T>(signal:AbortSignal|undefined,fn:()=>T):T{ return signal?abortCtx.run(signal,fn):fn(); } // #410
export const DEFAULT_BASE_URL = "https://apiv2.thebase.com";

export interface BaseClientOptions {
  /** Personal Access Token。未指定時は環境変数 BASE_ACCESS_TOKEN を読む。 */
  token?: string;
  /** API ベースURL（テスト時にモックへ差し替える）。 */
  baseUrl?: string;
  /** fetch 実装（テスト時にモックへ差し替える）。 */
  fetchFn?: typeof fetch;
  /** リクエスト間の最小間隔ミリ秒（既定 1100ms ≒ 54回/分で上限60回/分に余裕を持たせる）。 */
  minIntervalMs?: number;
  /** 429 / 5xx の最大再試行回数（既定 2）。 */
  maxRetries?: number;
  /** 待機関数（テスト時に差し替える）。 */
  sleepFn?: (ms: number) => Promise<void>;
  /** 1リクエストのタイムアウト（既定30秒、#87）。 */
  timeoutMs?: number;
}

export class BaseApiError extends Error {
  readonly status: number;
  readonly problemType?: string;
  /** 書き込みが実行されたかどうか不明な失敗か（#83）。 */
  readonly outcomeUnknown: boolean;
  constructor(status: number, message: string, problemType?: string, outcomeUnknown = false) {
    super(message);
    this.name = "BaseApiError";
    this.status = status;
    this.problemType = problemType;
    this.outcomeUnknown = outcomeUnknown;
  }
}

/** Retry-After（秒数 / HTTP-date）をミリ秒へ。上限60秒（#87）。不正値は null。 */
export function parseRetryAfterMs(header: string | null, nowMs: number = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(60_000, Number(trimmed) * 1000);
  if (/^-?\d*\.\d+$/.test(trimmed) || /^-\d+$/.test(trimmed)) return null; // 判定75 小数/負の遅延秒は不正として通常バックオフへ
  const at = Date.parse(trimmed);
  if (Number.isFinite(at)) return Math.min(60_000, Math.max(0, at - nowMs));
  return null;
}

const WRITE_UNKNOWN_NOTE =
  "書き込みが実行されたかどうかは不明です（結果不明）。自動再試行はしていません（非冪等な書き込みの二重実行防止）。" +
  "同じリクエストを再送する前に、対象を取得して現在の状態を確認してください。";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** #667 キャンセルで即座に抜ける（元の処理は信号合成側で止まる）。 */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined, makeError: () => Error = () => new BaseApiError(0, "キャンセルされたため実行しませんでした。")): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(makeError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}
/** 判定65: 注文検索は完全一致（クエリ付き可）だけを冪等な読み取り専用POSTとして扱う。 */
const isOrderSearchPath = (path: string): boolean => path === "/api/orders/search" || path.startsWith("/api/orders/search?");
const cancelledError = (unknown: boolean) => new BaseApiError(0,
  unknown ? `キャンセルされました。${WRITE_UNKNOWN_NOTE}` : "キャンセルされたため実行しませんでした。", undefined, unknown); // #667

export class BaseClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private lastRequestAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new TtlCache<unknown>();
  private cacheGeneration = 0;
  private inflight = new Map<string,{gen:number;promise:Promise<unknown>}>(); // #255/#286: 書き込み前のGETへ相乗り・再キャッシュしない
  readonly metrics: Metrics = newMetrics();
  metricsSummary() { return { ...metricsSummary(this.metrics), cache: this.cache.stats() }; }
  clearCache() { this.cacheGeneration++; this.cache.clear(); }

  constructor(options: BaseClientOptions = {}) {
    let token = (options.token ?? process.env.BASE_ACCESS_TOKEN)?.trim();
    if (!token && process.env.BASE_ACCESS_TOKEN_FILE) {
      try {
        // 判定60: 巨大ファイルの無制限読み込みでメモリを圧迫しない（トークンは通常数百文字）。
        const st = statSync(process.env.BASE_ACCESS_TOKEN_FILE);
        if (!st.isFile()) throw new Error("not a regular file"); // 判定74 FIFO等の特殊ファイルで停止しない
        if (st.size > 65_536) throw new Error("too large");
        token = readFileSync(process.env.BASE_ACCESS_TOKEN_FILE, "utf8").trim();
      }
      catch { throw new Error("BASE_ACCESS_TOKEN_FILE のファイルを読み取れませんでした。パスと権限を確認してください（内容は表示しません）。"); }
    }
    if (!token) {
      throw new Error(
        "環境変数 BASE_ACCESS_TOKEN が設定されていません。" +
          "BASE Developers（https://developers.thebase.com）で Personal Access Token を発行し、" +
          "MCPクライアントの設定で環境変数として渡してください。トークンをコードや設定ファイルに直書きしないでください。",
      );
    }
    // 判定65: 空白・制御文字入りトークンはヘッダー注入・誤設定のため起動時に拒否する（値は表示しない）
    if (/[\s\u0000-\u001f\u007f]/.test(token)) throw new Error("トークン（BASE_ACCESS_TOKEN）の形式が不正です（空白・改行・制御文字を含められません。値は表示しません）。");
    this.token = token;
    const rawBase = (options.baseUrl ?? process.env.BASE_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    if (options.baseUrl === undefined) { // #271 env経由の送信先固定（コード注入のモックは対象外、localhost例外）
      let u: URL; try { u = new URL(rawBase); } catch { throw new Error("BASE_API_BASE_URL がURLとして不正です。"); }
      const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
      if (u.username||u.password||u.search||u.hash||(u.pathname!=="/"&&u.pathname!=="")) throw new Error("BASE_API_BASE_URL は origin のみ許可します（パス・クエリ・userinfo不可）。");
      if (!local && (u.protocol !== "https:" || u.hostname !== "apiv2.thebase.com" || (u.port !== "" && u.port !== "443"))) // #669 公式ホストは443のみ（localhostは任意ポート可）
        throw new Error("BASE_API_BASE_URL は https://apiv2.thebase.com（ポートなし／443のみ）のみ許可します（トークンの誤送信防止。localhostはモック用に任意ポートを許可）。");
    }
    this.baseUrl = rawBase;
    this.fetchFn = options.fetchFn ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? 1100;
    this.maxRetries = options.maxRetries ?? 2;
    this.sleepFn = options.sleepFn ?? sleep;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    // 判定65: NaN/Infinity/負値の数値オプションで無制限再試行・即時失敗にしない
    if (!Number.isFinite(this.minIntervalMs) || this.minIntervalMs < 0 || this.minIntervalMs > 60_000) throw new Error("minIntervalMs は0〜60000の有限値で指定してください。");
    if (!Number.isInteger(this.maxRetries) || this.maxRetries < 0 || this.maxRetries > 10) throw new Error("maxRetries は0〜10の整数で指定してください。");
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > 300_000) throw new Error("timeoutMs は1〜300000の有限値で指定してください。");
  }

  /** トークンが渡っているかだけを返す（セットアップ診断用。値は決して返さない）。 */
  hasToken(): boolean {
    return this.token.trim().length > 0;
  }

  /** #666 候補値がこのクライアントの解決済みトークン（ファイル経由含む）と
   * 同一かだけを返す。値そのものは返さない（多店舗二重計上防止用）。 */
  matchesToken(candidate: string | undefined): boolean {
    const c = candidate?.trim();
    if (!c) return false;
    const a = Buffer.from(this.token), b = Buffer.from(c);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** GET リクエスト。クエリパラメータは undefined を除外する。 */
  async get<T>(path: string, query: Record<string, string | number | boolean | undefined> = {}, opts: { noCache?: boolean } = {}): Promise<T> { // #320 再照合用バイパス
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query).sort(([a],[b])=>a.localeCompare(b))) {
      if (v !== undefined) params.set(k, String(v));
    }
    const qs = params.toString();
    const full = qs ? `${path}?${qs}` : path;
    const ttl = opts.noCache || envDisabled(process.env.BASE_MCP_CACHE) ? 0 : cacheTtlForPath(path);
    const signal = abortCtx.getStore(); // #667
    if (signal?.aborted) throw new BaseApiError(0, "キャンセルされたため実行しませんでした。");
    if (ttl > 0) {
      const hit = this.cache.get(full); if (hit !== undefined) return structuredClone(hit) as T;
      const inflight=this.inflight.get(full);
      if(inflight && inflight.gen===this.cacheGeneration) return structuredClone(await raceAbort(inflight.promise, signal)) as T;
      // 相乗りGETは作成者の信号に束縛しない。作成者がキャンセルしても
      // 相乗り側は巻き添えにならず、各呼び出しは自信号でのみ失敗する。
      // 実送信はタイムアウトのみで止まり、完了時はキャッシュへ入る。
      const gen = this.cacheGeneration;
      const req = abortCtx.run(undefined as unknown as AbortSignal, () => this.request<T>("GET", full));
      this.inflight.set(full,{gen,promise:req as Promise<unknown>});
      req.then((data) => {
        if (gen === this.cacheGeneration) this.cache.set(full, structuredClone(data), ttl);
        if (this.inflight.get(full)?.promise === req) this.inflight.delete(full);
      }, () => { if (this.inflight.get(full)?.promise === req) this.inflight.delete(full); });
      return structuredClone(await raceAbort(req, signal)) as T;
    }
    return this.request<T>("GET", full);
  }

  /** POST リクエスト。 */
  async post<T>(path: string, body: unknown): Promise<T> {
    if (!isOrderSearchPath(path)) this.clearCache(); // #272 読み取り専用検索で全消去しない／判定65 接頭辞一致で書き込みを冪等扱いしない
    return this.request<T>("POST", path, body);
  }

  /** PUT リクエスト（在庫設定・ショップメモ等の安全な書き込みに使う）。 */
  async put<T>(path: string, body?: unknown): Promise<T> {
    this.clearCache();
    return this.request<T>("PUT", path, body);
  }

  /** DELETE リクエスト。実行後（失敗・結果不明時も含む）にキャッシュを消去する（#92）。 */
  async delete<T>(path: string): Promise<T> {
    this.clearCache(); // #272 削除中に古いキャッシュを返さない
    try { return await this.request<T>("DELETE", path); }
    finally { this.clearCache(); }
  }

  private request<T>(method: string, path: string, body?: unknown): Promise<T> {
    // 判定65: 相対パス（@host・//host等）で送信先ホストを差し替えられないよう絶対パスのみ許可する
    if (!/^\/(?!\/)[^\s\\\u0000-\u001f\u007f]*$/.test(path)) return Promise.reject(new BaseApiError(0, "APIパスが不正なため実行しませんでした（絶対パスのみ許可します）。"));
    // 判定71: 符号化区切り（%2e/%2f/%5c）や .. セグメントで別エンドポイントへ
    // トラバーサルさせない（unique_key等へ ../ を混ぜた場合の二重防御）。
    // 判定74: 二重符号化（%252e等）・NUL（%00）・%u符号化・過長UTF-8（%c0%ae等）・
    // フラグメント・セミコロン付き相対セグメント（..;）も遮断する。
    if (/%2e|%2f|%5c|%25(?:2e|2f|5c|00)|%00|%u00(?:2e|2f|5c)|%c0%(?:ae|af|9c)|%e0%80%(?:ae|af)|#|\.\.;/i.test(path) || /(^|\/)\.\.(\/|$|\?)/.test(path)) return Promise.reject(new BaseApiError(0, "APIパスが不正なため実行しませんでした（符号化区切り・相対セグメントは許可しません）。"));
    const signal = abortCtx.getStore(); // #667 呼び出し時点で固定（キュー待ち中も有効）
    const idempotentReq = method === "GET" || (method === "POST" && isOrderSearchPath(path));
    if (signal?.aborted) return Promise.reject(cancelledError(false)); // #667 キューへ入れない
    const sleepAbortable = async (ms: number): Promise<void> => { // #667 sleepも中断可能に
      if (!signal) { await this.sleepFn(ms); return; }
      await raceAbort(this.sleepFn(ms), signal);
      if (signal.aborted) throw cancelledError(false);
    };
    // 直列化して最小間隔を守る（並列呼び出しでもレート制限を超えない）。
    let fetchStarted = false; // #667 送信開始後のキャンセルは書き込み結果不明
    const run = async (): Promise<T> => {
      let attempt = 0;
      for (;;) {
        if (signal?.aborted) throw cancelledError(false); // #667 キュー待ち・再試行前
        const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
        if (wait > 0) await sleepAbortable(wait);
        if (signal?.aborted) throw cancelledError(false);
        this.lastRequestAt = Date.now();

        let res: Response;
        const t0 = Date.now();
        // #83: 自動再試行は冪等なGETのみ。書き込み（POST/PUT/DELETE）は
        // 結果不明のまま再送すると二重実行になるため再試行しない。
        const idempotent = method === "GET" || (method === "POST" && isOrderSearchPath(path)); // 注文検索は読み取り専用POST
        if (signal?.aborted) throw cancelledError(false); // #410/#667 送信前キャンセルは結果不明でない
        try {
          this.metrics.requests++; fetchStarted = true;
          res = await this.fetchFn(`${this.baseUrl}${path}`, {
            method, redirect: "manual", // 点検B: リダイレクト先へトークン・本文を送らない（3xxはエラー扱い）
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs), // #667 合成
            headers: {
              Authorization: `Bearer ${this.token}`,
              Accept: "application/json",
              ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
        } catch (e) {
          this.metrics.errors++; // #288: 接続失敗・タイムアウトも試行単位でエラーに数える
          this.metrics.total_ms += Date.now() - t0; // #262: 接続失敗・タイムアウトも平均応答に含める
          if (signal?.aborted) throw cancelledError(!idempotent); // #667 再試行しない。書き込みは結果不明
          if (idempotent && attempt < this.maxRetries) {
            attempt++;
            this.metrics.retries++; await sleepAbortable(backoffMs(attempt));
            continue;
          }
          const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
          const reason = timedOut
            ? `BASE API へのリクエストがタイムアウトしました（${Math.round(this.timeoutMs / 1000)}秒）。`
            : `BASE API への接続に失敗しました: ${(e as Error).message}`;
          throw new BaseApiError(0, idempotent ? reason : `${reason}${WRITE_UNKNOWN_NOTE}`, undefined, !idempotent);
        }

        this.metrics.total_ms += Date.now() - t0;
        this.metrics.by_status[String(res.status)] = (this.metrics.by_status[String(res.status)] ?? 0) + 1;
        if (!res.ok || res.status === 206) this.metrics.errors++; // 判定75 206は部分応答であり成功扱いしない
        if (res.status === 206) {
          try { void res.body?.cancel().catch(() => {}); } catch { /* 破棄 */ }
          if (signal?.aborted) throw cancelledError(!idempotent);
          if (idempotent && attempt < this.maxRetries) { attempt++; this.metrics.retries++; await sleepAbortable(backoffMs(attempt)); continue; }
          throw new BaseApiError(206, `BASE API が部分応答（HTTP 206）を返しました。完全な応答ではないため成功として扱いません。${idempotent ? "時間をおいて再試行してください。" : WRITE_UNKNOWN_NOTE}`, undefined, !idempotent);
        }
        if (res.ok) {
          if (res.status === 204) return undefined as T;
          let text: string;
          try { text = await readCappedText(res, 20_000_000); } catch (e) { this.metrics.errors++; // #288 本文読み取り失敗
            if ((e as Error).message === "error body too large") throw new BaseApiError(res.status, `BASE API 応答が大きすぎるため処理を中止しました。${idempotent ? "時間をおいて再試行してください。" : WRITE_UNKNOWN_NOTE}`, undefined, !idempotent); // 判定76 上限超過を読み取り失敗と区別し無駄な再試行をしない
            if (signal?.aborted) throw cancelledError(!idempotent); // #667
            if (idempotent && attempt < this.maxRetries) { attempt++; this.metrics.retries++; await sleepAbortable(backoffMs(attempt)); continue; }
            throw new BaseApiError(res.status, `BASE API 応答本文の読み取りに失敗しました。${idempotent?"時間をおいて再試行してください。":WRITE_UNKNOWN_NOTE}`, undefined, !idempotent);
          }
          if (text.length > 20_000_000) { this.metrics.errors++; throw new BaseApiError(res.status, `BASE API 応答が大きすぎるため処理を中止しました。${idempotent ? "時間をおいて再試行してください。" : WRITE_UNKNOWN_NOTE}`, undefined, !idempotent); } // #390/#856 2xx過大本文でも非冪等は結果不明（予算返却させない）
          if (text.trim() === "") return undefined as T;
          try {
            return JSON.parse(text) as T;
          } catch {
            this.metrics.errors++; // #288 非JSON応答
            // #87: 非JSON応答は成功として扱わずエラー化する。
            throw new BaseApiError(
              res.status,
              `BASE API がJSONでない応答を返しました（HTTP ${res.status}）。` +
                (idempotent ? "時間をおいて再試行してください。" : WRITE_UNKNOWN_NOTE),
              undefined,
              !idempotent,
            );
          }
        }

        // エラーは RFC 9457 Problem Details 形式。
        let problemType: string | undefined;
        let detail: string | undefined;
        try {
          // #499 エラー応答もサイズ上限付きで読む（巨大本文でメモリを圧迫しない）
          const raw = await readCappedText(res, 65_536);
          const problem = JSON.parse(raw) as { type?: unknown; title?: unknown; detail?: unknown };
          problemType = typeof problem.type === "string" ? scrubApiDetail(problem.type).slice(0, 200) : undefined; // 判定65 type内の資格情報も伏せる
          const d = problem.detail ?? problem.title;
          detail = typeof d === "string" ? d : undefined; // #495 非文字列detailは出さない
        } catch {
          // JSONでないエラー本文は無視する（本文をそのまま出さない）。
        }

        const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
        const redirect = res.status >= 300 && res.status < 400; // 判定64 非冪等3xxは実行済みか不明（読み取りは従来どおり）
        if (signal?.aborted) throw cancelledError(!idempotent && (retryable || redirect)); // #667 再試行前に中止
        if (idempotent && retryable && attempt < this.maxRetries) {
          attempt++;
          this.metrics.retries++;
          const waitMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? backoffMs(attempt);
          await sleepAbortable(waitMs);
          continue;
        }

        const unknown = !idempotent && (retryable || redirect); // 判定64
        throw new BaseApiError(
          res.status,
          errorMessageJa(res.status, detail) + (unknown ? WRITE_UNKNOWN_NOTE : ""),
          problemType,
          unknown,
        );
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return raceAbort(result, signal, () => cancelledError(!idempotentReq && fetchStarted)); // #667 キュー待ち中も即座に返す（実送信はrun冒頭で止まる）
  }
}

/** #499 応答本文を上限バイト数までだけ読む。超過分は破棄する。 */
async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get("content-length"));
  if (Number.isFinite(len) && len > maxBytes) { try { void res.body?.cancel().catch(() => {}); } catch { /* 破棄 */ } throw new Error("error body too large"); } // 判定68 読まずに捨てる本文も接続を解放する
  if (!res.body) { const s = await res.text(); if (Buffer.byteLength(s, "utf8") > maxBytes) throw new Error("error body too large"); return s; } // 判定76 文字数でなくバイト数で上限判定する
  const reader = res.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try {
  for (;;) { const { done, value } = await reader.read(); if (done) break;
    total += value.byteLength; if (total > maxBytes) { try { await reader.cancel(); } catch { /* 破棄 */ } throw new Error("error body too large"); }
    chunks.push(value); }
  } catch (e) { try { await reader.cancel(); } catch { /* 破棄 */ } throw e; } // 判定68 読み取り失敗時も接続を解放する
  finally { try { reader.releaseLock(); } catch { /* 解放済み */ } }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); // 判定75 不正UTF-8を置換文字でごまかさず読み取り失敗にする
}

/** #495 API detail中の個人情報・秘密を伏せる（氏名・住所等のラベル付き値も含む）。 */
export function scrubApiDetail(detail: string): string {
  let s = scrubSecretText(detail.normalize("NFKC")) // 判定60 AKIA形式・秘密鍵ブロック・秘密ラベルを先に伏せる
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(FREE_EMAIL_RE, "***@***") // 判定62 [dot]/。区切りメール／判定77 空白区切り・多段[dot]も伏せる
    .replace(/(?<!\d)\(0\d{1,4}\)[-\s./_・ー]?\d{1,4}[-\s./_・ー]\d{3,4}(?!\d)|(?<!\d)\(0\d{1,4}\)\d{7,8}(?!\d)|(?<!\d)\+81\(0\)\d{1,3}[-\s./_・ー]\d{1,4}[-\s./_・ー]\d{3,4}(?!\d)|(?<!\d)(?:\+81[-\s./_・ー]?[1-9]\d{0,3}|0\d{1,4})[-\s./_・ー]\d{1,4}[-\s./_・ー]\d{3,4}|(?<!\d)0\d{2,3}\(\d{3,4}\)\d{3,4}(?!\d)(?!\d)|(?<!\d)0[5789]0\d{8}(?!\d)|(?<!\d)\+\d{1,3}(?:[-\s.]\d{1,4}){2,5}(?!\d)|(?<!\d)\+\d{10,15}(?!\d)/g, "***-****-****") // 海外電話・判定62 +81(0)/スラッシュ区切りも全体で伏せる
    .replace(/〒\s?\d{3}[-ー\s]?\d{4}(?!\d)|(?<!\d)\d{3}[-ー]\d{4}(?!\d)/g, "***-****") // 判定62 〒100 0001形式／判定71 〒123ー4567
    .replace(/[A-Za-z0-9_-]{32,}/g, "***")
    .replace(/(?<!\d)\d{4}[- .]\d{4}[- .]\d{4}[- .]\d{4}(?!\d)|(?<!\d)\d{4}[- .]\d{6}[- .]\d{5}(?!\d)|(?<!\d)\d{4}[- .]\d{6}[- .]\d{4}(?!\d)|(?<!\d)\d{16}(?!\d)|(?<!\d)\d{15}(?!\d)/g,"***") // #668 16/15桁カードを12桁より先に（下4桁を残さない）・Diners 4-6-4
    .replace(/(?<!\d)\d{4}[- .]\d{4}[- .]\d{4}(?!\d)|(?<!\d)\d{12}(?!\d)/g,"***").replace(/\d[\d-]{8,}\d/g, "***").replace(/(?<!\d)\d{7}(?!\d)/g,"***"); // #534 カード・郵便7桁
  // ラベル付き個人情報（name: 山田太郎 / 住所=東京都… 等）は値ごと伏せる
  // #564 秘密ラベル（password/api_key/secret/token等）の値も伏せる
  // お届け先・送付先・受取人・購入者・氏名(カナ)等の日本語ラベルも対象（NFKC後）。
  const JA = "氏名\\s*\\(カナ\\)|氏名カナ|名前カナ|お届け先|送付先|配送先|届け先|受取人名|受取人|購入者名|購入者|お客様名|お客様|氏名|名前|宛名|住所|携帯番号|電話番号|電話|メールアドレス|メール|郵便番号|連絡先|フリガナ|パスワード|口座番号|口座名義|銀行口座|口座|生年月日|誕生日|年齢|性別|職業|年収|血液型|健康状態|障害|妊娠|婚姻|宗教|国籍|出身地|学歴|勤務先|学校名|出身校|家族構成|世帯人数|配偶者|本籍地|緊急連絡先|世帯主|出身大学|通院先|かかりつけ医|扶養家族|勤務先名|配偶者名|緊急連絡先氏名|世帯主名|同居人|友人|同僚|上司|大家|借主|主治医|患者名|生徒名|教師名|販売者名|顧客担当者|担当者名|責任者名|代表者名|カード名義人|カード名義|名義人|代表|従業員名|社員名|会員名|利用者名|申込者名|申請者名|登録者名|来客名|宿泊者名|搭乗者名|運転者名|配達員名|身元保証人|連帯保証人|保証人名|相続人|遺言執行者|後見人|親権者|扶養者|被扶養者|同居家族|家族氏名|同僚名|相続人名|後見人名|義母|義父|継母|継父|親友|恋人|婚約者|管理人名|保証人氏名|担当者氏名|責任者氏名|代表者氏名|従業員氏名|会員氏名|申込者氏名|担当者|代表者|診断名|給料|月給|保険証番号|住民票コード|基礎年金番号|学生証番号|社員番号|PINコード|振込名義|口座名義人|振込人|入金者|送金者|代表者カナ|担当者カナ|顧客カナ|保証人|保護者|続柄|旧姓|賞与|借入残高|ローン残高|卒業校|血圧|心拍数|体温|服薬|処方薬|主催者名|主催者|登壇者名|登壇者|発表者名|発表者|司会者名|司会者|審判名|審判|介護者名|介護者|賃借人名|賃借人|賃貸人名|賃貸人|原告名|原告|被告名|被告|申立人名|申立人|有権者名|有権者|作業者名|作業者|設置者名|設置者|技術者名|技術者|検査員名|検査員|監査人名|監査人|設計者名|設計者|開発者名|開発者|保守担当者|保守担当|貢献者名|貢献者|搭乗者|乗客名|乗客|来場者名|来場者|参加者名|参加者|購読者名|購読者|視聴者名|視聴者|応募者名|応募者|候補者名|候補者|承認者名|承認者|審査員名|審査員|運転手名|運転手|目撃者名|目撃者|借入人名|借入人|貸付人名|貸付人|被保険者名|被保険者|契約者名|契約者|請求者名|請求者|弁護士名|弁護士"; // 判定74 役割ラベル // 判定73 保証人・保護者・健康/金融ラベル // 判定72 振込・入金・カナ系ラベル // 判定71 担当者・代表者・診断名・給料・本人確認番号ラベル // 判定70 家族形態・役割氏名ラベル // 判定69 家族・役割ラベル // 判定60/66 口座系／判定62 生年月日・誕生日／判定63 機微属性ラベル／判定65 学校・家族・本籍
  // 改行跨ぎ住所: 住所系ラベルの値は、ラベル行（コロン含む）でない継続行（2行目以降）も伏せる。
  s = s.replace(/((?:住所|お届け先|送付先|配送先|届け先)\s*[:=：]\s*)[^\n\r,;、}]+(?:\r?\n(?![^\n\r]{1,40}[:=：])[^\n\r,;、}]+)*/g, "$1***");
  s = s.replace(new RegExp(`("(?:customer_?name|buyer_?name|recipient_?name|full_?name|billing_?name|shipper_?name|customer|buyer|recipient|name|address|tel|phone|email|mail_?address|zip_?code|postal_?code|password|passwd|secret|api_?key|access_?token|refresh_?token|token|authorization|credential|${JA})"\\s*:\\s*")[^"]*(")`, "gi"),"$1***$2"); // #534 JSON形式
  s = s.replace(new RegExp(`((?:${JA})(?:は|が)\\s*)([^,;、\\n\\r}]+)`, "g"),"$1***"); // #534 助詞付き
  s = s.replace(new RegExp(`((?:customer_?name|buyer_?name|recipient_?name|full_?name|billing_?name|shipper_?name|customer|buyer|recipient|name|address|tel|phone|email|mail_?address|zip_?code|postal_?code|password|passwd|secret|api_?key|access_?token|refresh_?token|token|authorization|credential|${JA})\\d*\\s*[:=：]\\s*)([^,;、\\n\\r}]+)`, "gi"), "$1***");
  // #564 コロン無しラベル（"氏名 山田太郎" / "name is Yamada" / "token abc123"）も値ごと伏せる。
  // 日本語ラベルは空白区切りの値（次の区切りまで）、英語ラベルは is/空白の後の1〜2語。
  s = s.replace(new RegExp(`((?:${JA})\\s+)([^,;、\\n\\r}]+)`, "g"),"$1***");
  s = s.replace(/\b((?:customer_?name|buyer_?name|recipient_?name|full_?name|password|passwd|secret|api_?key|access_?token|refresh_?token|token|authorization|credential)\s+(?:is\s+)?)(\S+)/gi,"$1***");
  s = s.replace(/\b((?:name|address)\s+is\s+)([^,;\n\r}]+)/gi,"$1***");
  s = s.replace(/\b((?:customer|buyer|recipient|shipper|consignee|remitter|depositor|policy[ _]holder)\s+)([^,;、\n\r}]+)/gi,"$1***"); // 判定72 remitter/depositor/policy holderの空白形式 // #724 customer Yamada Taro
  s = s.replace(/\b((?:name|full_?name|billing_?name)\s+)([^\s,;、\n\r}]+(?:\s+[^\s,;、\n\r}]+)?)/gi,"$1***"); // #724 name Yamada Taro
  // 判定63: 【氏名】山田／氏名「山田」等の括弧ラベル形式
  s = s.replace(new RegExp(`(【(?:${JA})】\\s*)([^\\s,;、\\n\\r}]+)`, "g"), "$1***");
  s = s.replace(new RegExp(`((?:${JA})\\s*[「『])[^」』]+([」』])`, "g"), "$1***$2");
  // 判定64: 氏名[山田太郎]等の角括弧ラベル形式
  s = s.replace(new RegExp(`((?:${JA})\\s*\\[)[^\\]]+(\\])`, "g"), "$1***$2");
  // 判定64: 英語機微属性はラベル形式（JSON/コロン/is）のみ伏せる。
  // 商品仕様の裸のage/gender等の文（age limit等）は伏せない。
  const EN_SENSITIVE = "marital status|blood type|nationality|religion|age|gender|occupation|salary|income|emergency contact|birthdate|place of birth|home town|hometown|passport number|social security number|security answer|tax id|date of birth|birth date|passport no|license no|account no|routing no|swift code|ssn|social security|credit card|card no|ship to|deliver to|wife name|husband|mother|father|sister|brother|daughter|son|neighbor|roommate|friend|colleague|boss|landlord|tenant|doctor|patient|student|teacher|seller|merchant|client|guardian|next of kin|beneficiary|applicant|registrant|guest name|cardholder|account holder|holder name|wife|coworker|classmate|teammate|housemate|landlady|nanny|tutor|mentor|volunteer|donor|heir|executor|trustee|guarantor|co-signer|cosigner|stepmother|stepfather|godparent|life partner|best friend|ex-wife|ex-husband|supervisor|nominee|candidate|approver|reviewer|assignee|reporter|diagnosis|medical record|heart rate|gender identity|remitter|depositor|policy[ _]holder|spouse|passenger|organizer|speaker|presenter|referee|caregiver|lessee|lessor|host|installer|technician|inspector|auditor|designer|developer|maintainer|contributor|complainant|defendant|plaintiff|voter|rider|attendee|participant|subscriber|visitor|courier|driver|witness|borrower|lender|insured|claimant|attorney|director|founder|president|manager|admin|moderator|operator|partner|vendor|supplier|editor|creator|translator|photographer|model|influencer|resident|citizen|shipper|consignor|payee"; // 判定74 役割ラベル // 判定73 spouse等の役割ラベル // 判定72 remitter/depositor/policy holder // 判定71 業務役割・健康ラベル // 判定70 家族形態・役割ラベル // 判定69 家族・役割ラベル // 判定68 // 判定65/66
  s = s.replace(new RegExp(`("(?:${EN_SENSITIVE})"\\s*:\\s*")[^"]*(")`, "gi"), "$1***$2");
  s = s.replace(new RegExp(`\\b((?:${EN_SENSITIVE})\\s*[:=]\\s*)([^,;\\n\\r}]+)`, "gi"), "$1***");
  s = s.replace(new RegExp(`\\b((?:${EN_SENSITIVE})\\s+is\\s+)([^,;\\n\\r}]+)`, "gi"), "$1***");
  // 判定64: address Tokyo…（大文字・数字始まりの住所様式のみ）
  s = s.replace(/\b(address[ \t]+)([A-Z0-9][^,;\n\r}]*)/g, "$1***");
  // #858 秘密同義語ラベル（JSON/コロン/空白形式）
  s = s.replace(/("(?:passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)"\s*:\s*")[^"]*(")/gi, "$1***$2");
  s = s.replace(/\b((?:passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)\s*[:=：]\s*)([^,;、\n\r}]+)/gi, "$1***");
  s = s.replace(/\b((?:passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)\s+(?:is\s+)?)(\S+)/gi, "$1***");
  return s.slice(0, 200);
}

function errorMessageJa(status: number, detail?: string): string {
  const base = (() => {
    switch (status) {
      case 400:
        return "リクエストの形式が正しくありません（400）。パラメータを確認してください。";
      case 401:
        return "認証に失敗しました（401）。Personal Access Token の有効期限切れ、または未設定の可能性があります。BASE Developers で新しいトークンを発行して差し替えてください。";
      case 403:
        return "権限がありません（403）。トークンに必要なスコープ（user.read / items.read / orders.read）が含まれているか確認してください。スコープは発行後に変更できないため、不足している場合は新しいトークンを発行してください。";
      case 404:
        return "対象が見つかりませんでした（404）。IDや注文キーが正しいか確認してください。";
      case 429:
        return "レート制限に達しました（429）。しばらく待ってから再試行してください（2027年1月から60リクエスト/分の制限が導入予定です）。";
      default:
        return status >= 500
          ? `BASE API 側でエラーが発生しました（${status}）。時間をおいて再試行してください。`
          : `BASE API エラー（${status}）。`;
    }
  })();
  const safe=detail?scrubApiDetail(detail):undefined; return safe ? `${base} 詳細: ${safe}` : base; // #495
}
