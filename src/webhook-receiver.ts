/**
 * Webhook受信によるイベント駆動通知・状態キャッシュ（#56）。
 *
 * ローカル受信基盤のみ。既定は 127.0.0.1 バインドで、公開エンドポイントの
 * 外部公開はしない（公開するかどうかは利用者のインフラ判断）。
 *
 * 注意（未確認事項）: 2026-12-13時点で、BASE API v2（β）の公式Webhook
 * 仕様（イベント種別・署名方式・登録方法）は公式ドキュメントで確認できて
 * いない。本実装は汎用JSONイベント受信として作り、署名は任意の
 * HMAC-SHA256（x-base-signature / x-signature ヘッダ、"sha256=<hex>" 形式も可）
 * に対応する。公式仕様が公開されたら、イベント名の対応表と署名検証を
 * 実仕様へ寄せること（docs/webhook-receiver.md）。
 *
 * 個人情報: 受信ペイロードは状態キャッシュに要約だけを残し、
 * 購入者の氏名・住所・電話・メールは保存しない。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { maskPiiDeep } from "./pii.js";

export interface WebhookEventSummary {
  /** イベント種別（type / event フィールド、なければ "unknown"） */
  type: string;
  /** 重複排除キー（id / event_id、なければ受信時刻ベース） */
  id: string;
  receivedAt: string;
  /** PIIを伏せた要約ペイロード */
  payload: unknown;
}

/** 直近イベントの状態キャッシュ（重複排除つき、メモリ内のみ）。 */
export class WebhookEventCache {
  private events: WebhookEventSummary[] = [];
  private seen = new Set<string>();
  constructor(private readonly maxEvents = 100, private readonly maxBytes = 10_000_000) {}

  /** 追加できたら true、重複なら false。 */
  add(event: WebhookEventSummary): boolean {
    if (this.seen.has(event.id)) return false;
    this.seen.add(event.id);
    this.events.push(event);
    while (this.events.length > 1 && JSON.stringify(this.events).length > this.maxBytes) {
      const d = this.events.shift()!; this.seen.delete(d.id);
    }
    if (this.events.length > this.maxEvents) {
      const dropped = this.events.splice(0, this.events.length - this.maxEvents);
      for (const d of dropped) this.seen.delete(d.id);
    }
    return true;
  }

  list(type?: string): WebhookEventSummary[] {
    return type ? this.events.filter((e) => e.type === type) : [...this.events];
  }

  get size(): number {
    return this.events.length;
  }
}

export function summarizeEvent(raw: unknown, now: Date = new Date()): WebhookEventSummary {
  const obj = (raw !== null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawType = typeof obj.type === "string" ? obj.type
    : typeof obj.event === "string" ? obj.event : "unknown";
  const type = rawType.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 100) || "unknown"; // #290 ログ汚染・長さ制限
  const rawId = obj.id ?? obj.event_id;
  const id = typeof rawId === "string" || typeof rawId === "number"
    ? `${type}:${rawId}`
    : `${type}:${now.toISOString()}:${Math.random().toString(36).slice(2, 8)}`;
  const safeId = id.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200);
  return { type, id: safeId, receivedAt: now.toISOString(), payload: maskPiiDeep(raw) };
}

/** HMAC-SHA256署名の検証（定数時間比較）。 */
export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header) return false;
  const given = header.startsWith("sha256=") ? header.slice("sha256=".length) : header;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface WebhookReceiverOptions {
  port?: number;
  /** 既定 127.0.0.1。外部公開しない。 */
  host?: string;
  /** 設定時はHMAC署名必須。環境変数 BASE_MCP_WEBHOOK_SECRET から読む想定。 */
  secret?: string;
  cache?: WebhookEventCache;
  /** 新規イベント受信時の通知コールバック（イベント駆動通知の接続点）。 */
  onEvent?: (event: WebhookEventSummary) => void;
  maxBodyBytes?: number;
}

export interface WebhookReceiver {
  server: Server;
  cache: WebhookEventCache;
  /** 実際に待ち受けているポート（port=0指定時の確認用） */
  port: () => number;
  close: () => Promise<void>;
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

export function startWebhookReceiver(options: WebhookReceiverOptions = {}): Promise<WebhookReceiver> {
  if (options.secret !== undefined && options.secret.trim() === "") throw new Error("Webhook secretが空です。未設定にするか、空でない値を設定してください（無認証への倒れ防止）。"); // #290
  const cache = options.cache ?? new WebhookEventCache();
  const maxBody = options.maxBodyBytes ?? 1_000_000;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? "").toLowerCase();
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return sendJson(res, 403, { error: "forbidden host" }); // #290 DNSリバインディング対策
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, { ok: true, cached_events: cache.size });
    }
    if (req.method === "GET" && url.pathname === "/events") {
      if (options.secret) {
        const auth = String(req.headers.authorization ?? "");
        const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        const a = Buffer.from(given), b = Buffer.from(options.secret);
        if (!(a.length === b.length && timingSafeEqual(a, b))) return sendJson(res, 401, { error: "unauthorized" }); // #290 secret設定時は閲覧も認証必須
      }
      return sendJson(res, 200, { events: cache.list(url.searchParams.get("type") ?? undefined) });
    }
    if (req.headers.origin) return sendJson(res, 403, { error: "forbidden origin" }); // #386 ブラウザ単純POST注入防止
    if (req.method !== "POST" || url.pathname !== "/webhook") {
      return sendJson(res, 404, { error: "not found" });
    }
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) return sendJson(res, 415, { error: "content-type must be application/json" }); // #386
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBody) req.destroy();
      else chunks.push(chunk);
    });
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      if (options.secret) {
        const header = (req.headers["x-base-signature"] ?? req.headers["x-signature"]) as string | undefined;
        if (!verifySignature(options.secret, body, header)) {
          return sendJson(res, 401, { error: "invalid signature" });
        }
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString("utf8"));
      } catch {
        return sendJson(res, 400, { error: "invalid json" });
      }
      const event = summarizeEvent(parsed);
      const added = cache.add(event);
      if (added) options.onEvent?.(event);
      return sendJson(res, 200, { ok: true, duplicate: !added, type: event.type });
    });
    req.on("error", () => sendJson(res, 400, { error: "request error" }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8787, options.host ?? "127.0.0.1", () => {
      resolve({
        server,
        cache,
        port: () => (server.address() as { port: number }).port,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
