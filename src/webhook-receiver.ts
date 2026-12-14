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
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { maskPiiDeep, scrubPiiText } from "./pii.js";
import { isPersonalKeyNormalized, normalizePersonalKey } from "./masking.js"; // 判定73 マスキング側の個人キー判定と統一

export interface WebhookEventSummary {
  /** イベント種別（type / event フィールド、なければ "unknown"） */
  type: string;
  /** 重複排除キー（id / event_id、なければ受信時刻ベース） */
  id: string;
  receivedAt: string;
  /** PIIを伏せた要約ペイロード */
  payload: unknown;
}

function cloneEvent<T>(v: T): T { try { return structuredClone(v); } catch { try { return JSON.parse(JSON.stringify(v)) as T; } catch { return v; } } } // #723
/** 直近イベントの状態キャッシュ（重複排除つき、メモリ内のみ）。 */
export class WebhookEventCache {
  private events: WebhookEventSummary[] = [];
  private seen = new Set<string>();
  private seenOrder: string[] = []; // #570 墓標FIFO（イベント本体の追い出しと独立）
  private totalBytes = 0; // #699
  private readonly maxEvents: number;
  private readonly maxBytes: number;
  private readonly maxSeen: number;
  constructor(maxEvents = 100, maxBytes = 10_000_000) {
    this.maxEvents = Number.isFinite(maxEvents) && maxEvents >= 1 ? Math.floor(maxEvents) : 100; // #570 不正上限で無制限化しない
    this.maxBytes = Number.isFinite(maxBytes) && maxBytes >= 1 ? Math.floor(maxBytes) : 10_000_000;
    this.maxSeen = Math.max(this.maxEvents * 10, 1000);
  }

  /** 保存できたら true、重複なら false、単体でバイト上限を超え保存できない場合は "too_large"。
   * #570: 本体が容量で追い出されても重複排除キー（墓標）は残す。再送が
   * 追い出し後に再処理されない。墓標自体も上限付きFIFOで無制限には増えない。
   * 保存不可（too_large）では墓標を残さない（再送が duplicate 扱いで消えない）。 */
  add(eventIn: WebhookEventSummary): boolean | "too_large" {
    const event = cloneEvent(eventIn); // #723 呼び出し側・onEventの変更でキャッシュを汚染しない
    const evBytes=(e:WebhookEventSummary)=>{try{return Buffer.byteLength(JSON.stringify(e),"utf8");}catch{return this.maxBytes+1;}}; // #699 実バイト数
    if (evBytes(event) > this.maxBytes) return "too_large"; // 追加成功扱いで消えず、墓標も残さない
    const seenKey = event.id.length > 512 ? createHash("sha256").update(event.id, "utf8").digest("hex") : event.id; // #723 墓標の肥大防止
    if (this.seen.has(seenKey)) return false;
    this.seen.add(seenKey); this.seenOrder.push(seenKey);
    while (this.seenOrder.length > this.maxSeen) { const old = this.seenOrder.shift()!; this.seen.delete(old); }
    this.events.push(event); this.totalBytes += evBytes(event);
    while (this.events.length > 0 && this.totalBytes > this.maxBytes) { const old=this.events.shift()!; this.totalBytes -= evBytes(old); } // #570/#699 増分計算
    if (this.events.length > this.maxEvents) { const removed=this.events.splice(0, this.events.length - this.maxEvents); for(const old of removed) this.totalBytes-=evBytes(old); } // #699
    return true;
  }

  list(type?: string): WebhookEventSummary[] {
    return cloneEvent(type ? this.events.filter((e) => e.type === type) : this.events); // #723 参照共有しない
  }

  get size(): number {
    return this.events.length;
  }
}

/** #860 保存用要約: 自由文（氏名・住所等を含み得る文字列）は保存しない。
 * 保持するのは数値・真偽・nullと、安全な識別子/列挙/時刻らしい短いASCII文字列だけ。
 * それ以外の文字列は長さだけを残す伏せ字に置換する（容量判定も従来どおり働く）。
 * キーも安全な識別子以外は伏せる。docs/webhook-receiver.md の
 * 「氏名・住所・電話・メールを保存しない」主張と一致させる。 */
function summarizePayload(value: unknown, depth = 0, key = "", parentKey = ""): unknown {
  if (depth > 30) return "***";
  // 判定65: camelCaseキーもsnake_caseへ寄せて機微判定する（yearsOld/orderId等）
  const nk = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const parentNk = parentKey.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  // 判定73: マスキング側で個人キーと判定されるものは型によらず保存しない
  // （bic_code/skype_id/graduation_date等の文字列・数値・真偽の素通り防止。
  // order_id/item_id/total/price/status/created_at等の業務値は従来どおり保持）
  if ((typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    && isPersonalKeyNormalized(normalizePersonalKey(key))) return "***";
  // 判定72: 振込人等の個人紐付けID・健康/金融指標・機微真偽は型によらず保存しない
  if ((typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    && /^(remitter_id|depositor_id|sales_rep_id|policy_holder_id|viral_load|glucose_level|body_fat_percentage|iq_score|monthly_rent|mortgage_amount|hiv_positive|mental_illness|criminal_record)$/.test(nk)) return "***";
  // 判定65: 個人文脈配下の汎用id/code/status等は保存しない（order配下は保持）
  if ((typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    && /^(customer|patient|member|user|account|employee|student|guardian|spouse|child|parent|family|emergency|billing|shipping|delivery|recipient|buyer|purchaser|consignee|identity|personal|profile|contact|wife|husband|mother|father|sister|brother|daughter|son|neighbor|roommate|friend|colleague|coworker|classmate|teammate|housemate|landlady|nanny|tutor|mentor|volunteer|donor|heir|executor|trustee|guarantor|co_signer|stepmother|stepfather|godparent|ex_wife|ex_husband|best_friend|life_partner|boss|landlord|tenant|doctor|patient|teacher|seller|merchant|client|beneficiary|applicant|registrant|guest|shipper|consignor|payee|cardholder|holder|representative|director|founder|president|moderator|operator|attendee|participant|subscriber|follower|courier|driver|editor|creator|borrower|lender|notary|supervisor|nominee|candidate|approver|reviewer|assignee|reporter|host|passenger|organizer|speaker|presenter|referee|in_charge|caregiver|lessee|lessor|installer|technician|inspector|auditor|designer|developer|maintainer|contributor|complainant|defendant|plaintiff|voter|rider)(_|$)/.test(parentNk) // 判定73 主催/搭乗等の配下も // 判定70 家族・役割配下の汎用id/code/status等も保存しない／判定71 業務役割配下も
    && /^(id|code|status|state|type|event|result|action|method)$/.test(nk)) return "***";
  // 判定71: 数値の個人紐付けID・本人確認番号も保存しない
  // （文字列形は機微接頭辞判定で伏せていたのに、数値形だけ素通りしていた）。
  if ((typeof value === "number" || typeof value === "boolean")
    && /^(customer|member|user|account|supervisor|nominee|candidate|approver|reviewer|assignee|reporter|guardian|spouse|child|parent|family|emergency|recipient|buyer|purchaser|consignee|identity|personal|profile|contact|wife|husband|mother|father|sister|brother|daughter|son|neighbor|roommate|friend|colleague|boss|landlord|tenant|doctor|patient|student|teacher|seller|merchant|client|beneficiary|applicant|registrant|guest|employee|organizer|speaker|presenter|referee|host|passenger|caregiver|lessee|lessor|witness|guarantor|installer|technician|inspector|auditor|designer|developer|maintainer|contributor|complainant|defendant|plaintiff|voter|rider)_(id|number|no|code)$/.test(nk)) return "***"; // 判定73 役割IDの数値・真偽形も保存しない
  if (typeof value === "number"
    && /^(emergency_number|resident_id|id_number|certificate_number|health_insurance|diagnosis_code|medical_record|heart_rate|salary_amount|monthly_income|bonus_amount|latitude_deg|longitude_deg|unit_number|floor_number)$/.test(nk)) return "***";
  if (typeof value === "number" && /^(years_old|age_years)$/.test(nk)) return "***"; // 判定65 年齢別名
  // 判定64: 個人日付・個人コード/番号・機微コードは型によらず保存しない（order_id等は保持）
  if ((typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    && /^(married_at|diagnosed_at|due_date|last_login_at|employee_code|patient_code|member_number|customer_number|health_status_code|gender_code|blood_type_code|diagnosis_code)$/.test(nk)) return "***";
  // 判定60: 数値でも年齢・座標・カード/口座番号等の機微キーは保存しない。
  if (typeof value === "number" && /(^|_)(age|birth_year|latitude|longitude|lat|lng|lon|card_number|account_number|tel|phone|zip|postal_code|my_number)(_|$)/.test(nk)) return "***"; // 判定61 customer_age等の接頭辞付きも保存しない
  // 判定62: 金融・健康・下4桁等の機微数値と、健康・属性系の真偽値も保存しない。
  if (typeof value === "number" && /(^|_)(salary|annual_income|income|bank_balance|account_balance|balance|credit_score|credit_limit|weight|height|blood_pressure|card_last4|card_last_4|account_last4|last4)(_|$)/.test(nk)) return "***";
  // 判定63: 健康指標・金融・本人確認番号・下4桁別名の数値も保存しない
  if (typeof value === "number" && /(^|_)(bmi|blood_sugar|heart_rate|body_temperature|cholesterol|bonus|compensation|wage|savings|debt|loan_amount|pension_no|pension_number|employee_no|last_four_digits|card_ending|birth_month|birth_day)(_|$)/.test(nk)) return "***";
  if (typeof value === "boolean" && /(^|_)(pregnant|minor|disabled|disability|allergy|diagnosis|medical|health|religion|nationality)(_|$)/.test(nk)) return "***";
  // 判定63: 婚姻・性別・家族・組合等の属性真偽も保存しない
  if (typeof value === "boolean" && /(^|_)(married|female|male|children|union_member|student|employee)(_|$)/.test(nk)) return "***";
  // 判定66: 政治・債務・破産・ブラックリスト等の機微な真偽値も保存しない
  if (typeof value === "boolean" && /(^|_)(political|debt|bankrupt|blacklisted|creditworthy|fraud)(_|$)/.test(nk)) return "***";
  // 判定74: 健康・金融の数値/真偽はキー名の部分一致で汎用的に保存しない
  // （glucose/cholesterol/blood_pressure/salary/debt/credit_score等。
  // order total/price/status等の業務値は対象外）。
  if ((typeof value === "number" || typeof value === "boolean")
    && /(glucose|cholesterol|blood_pressure|systolic|diastolic|heart_rate|pulse_rate|bmi|body_fat|oxygen_saturation|spo2|body_temperature|diagnos|medication|pregnan|salary|income|wage|bonus|debt|loan|mortgage|monthly_rent|credit_score|credit_limit|bank_balance|account_balance|savings|pension|net_worth|viral_load|iq_score|hiv|mental_illness|criminal_record|bankrupt|blacklisted)/.test(nk)) return "***";
  if (typeof value === "string") {
    // 判定74: 汎用status/state/resultでも機微な列挙値自体は保存しない
    const enumVal = value.trim().toLowerCase().replace(/[-\s]+/g, "_");
    if (/^(pregnant|divorced|widowed|widow|widower|disabled|disability|hiv_positive|hiv_negative|bankrupt|blacklisted|minor|female|male|nonbinary|non_binary|married|single|unemployed|employed|retired|deceased|diagnosed|in_treatment|hospitalized|addicted|criminal|convicted|immigrant|refugee|homeless|low_income|high_income|creditworthy|delinquent|defaulted)$/.test(enumVal)) return "***";
    // 許可リスト化: 識別子・列挙・時刻らしいフィールド名のときだけ文字列を残す。
    // 判定60: ただし機微な接頭辞（customer/member/user/account/device/payment/api/private/
    // personal/identity/download/share/invite/gift/coupon/referral/tracking/delivery/billing/
    // secret/auth/token/password/birth等）の *_id/*_key/*_code/*_at/*_date は保存しない。
    // *_status/*_type は列挙値のため従来どおり保持する。*_key は注文・商品系だけ保持する。
    const sensitivePrefix = /^(customer|member|user|account|device|payment|api|private|personal|identity|download|share|invite|gift|coupon|referral|point|reward|tracking|delivery|billing|secret|auth|token|password|session|credential|birth|employee|student|patient|guardian|spouse|child|parent|family|visitor|fingerprint|advertising|biometric|health|medical|pregnancy|marital|blood|born|wedding|anniversary|emergency|kin|relative|friend|colleague|seller|merchant|vendor|insured|policyholder|claimant|witness|attorney|doctor|nurse|hired|graduated|death|deceased|married|diagnosed|diagnosis|gender|due|last_login|login|reset|access|activation|magic|unlock|entry|door|insurance|passport|license|card|bank|profile|contact|owner|staff|manager|admin|partner|supplier|client|recipient|buyer|purchaser|consignee|shipping|wife|husband|mother|father|sister|brother|daughter|son|neighbor|roommate|boss|landlord|tenant|teacher|sibling|cousin|uncle|aunt|niece|nephew|fiance|fiancee|girlfriend|boyfriend|editor|creator|borrower|lender|notary|courier|driver|attendee|participant|subscriber|follower|moderator|operator|president|director|founder|representative|beneficiary|applicant|registrant|guest|shipper|consignor|payee|cardholder|holder|coworker|classmate|teammate|housemate|flatmate|landlady|nanny|tutor|mentor|mentee|volunteer|donor|sponsor|heir|heiress|executor|trustee|guarantor|co_signer|cosigner|stepmother|stepfather|stepsister|stepbrother|stepchild|stepparent|godparent|godmother|godfather|ex_wife|ex_husband|ex_partner|best_friend|close_friend|life_partner|domestic_partner|host_family|governess|supervisor|nominee|candidate|approver|reviewer|assignee|reporter|resident|certificate|organizer|speaker|presenter|referee|host|passenger|caregiver|lessee|lessor|installer|technician|inspector|auditor|designer|developer|maintainer|contributor|complainant|defendant|plaintiff|voter|rider|bic|skype|zoom|teams|signal|graduation|hire|termination|admission|discharge|vaccination)_/.test(nk); // 判定73 主催/登壇/搭乗等の個人紐付け接頭辞 // 判定71 業務役割・居住者・証明書の個人紐付け接頭辞 // 判定70 家族形態・役割の個人紐付け接頭辞 // 判定69 家族・役割の個人紐付け接頭辞 // 判定68 profile/contact/owner/staff/recipient等の個人紐付け接頭辞 // 判定63/66 camelCase・大文字キーでも機微判定する 個人紐付けID・個人日付の接頭辞拡充／判定64／判定67 コード・本人確認・カード/銀行系接頭辞
    // 判定63: 機微な*_status/*_type（health_status等）は列挙値でも保存しない
    const sensitiveStatus = /(health|pregnancy|medical|marital|blood|disability|diagnosis|allergy|religion|nationality|gender|sexual|political|vaccination|credit|debt|employment|immigration|criminal|addiction|mental|fertility|genetic|hiv|bankrupt|blacklist|income|salary)/.test(nk); // 判定66/73/74 機微status系は列挙値でも保存しない
    const safeField = /^(type|event|id|event_id|status|state|kind|action|result|unique_key|sku|code|currency|method|payment_method)$/.test(nk) // 判定66
      || (!sensitiveStatus && /(_status|_type)$/.test(nk))
      || (!sensitivePrefix && !sensitiveStatus && /(_id|_ids|_at|_date|_code)$/.test(nk)) // 判定64 gender_code/diagnosis_code等の機微コード
      || /^(unique|order|item|shop|product|category|event)_key$/.test(nk); // 判定66
    const safe = safeField && /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/.test(value)
      && !value.includes("://") && scrubPiiText(value) === value;
    return safe ? value : "*".repeat(Math.min(Math.max(value.length, 3), 2000));
  }
  if (Array.isArray(value)) return value.map((v) => summarizePayload(v, depth + 1, key, parentKey));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(k) && scrubPiiText(k) === k;
      let outKey = safeKey ? k : "***";
      if (Object.prototype.hasOwnProperty.call(out, outKey)) { let i = 2; while (Object.prototype.hasOwnProperty.call(out, `${outKey} (${i})`)) i++; outKey = `${outKey} (${i})`; }
      const summarized = k === "__proto__" ? "***" : summarizePayload(v, depth + 1, k, key); // #861相当
      if (outKey === "__proto__") Object.defineProperty(out, outKey, { value: summarized, enumerable: true, configurable: true, writable: true });
      else out[outKey] = summarized;
    }
    return out;
  }
  return value;
}

export function summarizeEvent(raw: unknown, now: Date = new Date()): WebhookEventSummary {
  const obj = (raw !== null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawType = typeof obj.type === "string" ? obj.type
    : typeof obj.event === "string" ? obj.event : "unknown";
  // #496 typeは機械可読な識別子だけ通す（氏名・メール・電話等はunknownへ伏せる）
  const type = /^[A-Za-z][A-Za-z0-9._:-]{0,99}$/.test(rawType) && scrubPiiText(rawType)===rawType ? rawType : "unknown";
  // #570 重複排除キーは event_id 優先（idは対象IDのことがある）。
  // #780 空文字・空白のみ・非スカラー（オブジェクト/配列/真偽値/null）は欠落扱いにし、
  // 次候補 id、それも無ければ本文ハッシュへ倒す（空event_id同士が同一キーで消えない）。
  const usableId = (v: unknown): v is string | number =>
    (typeof v === "string" && v.trim() !== "") || (typeof v === "number" && Number.isFinite(v));
  const rawId = usableId(obj.event_id) ? obj.event_id : usableId(obj.id) ? obj.id : undefined;
  // #570 キー順違いの再送でも同一イベントとして重複排除できるよう正規化してハッシュする
  const canonical=(v:unknown,d=0):unknown=>d>30?"__deep__":Array.isArray(v)?v.map(x=>canonical(x,d+1)):v!==null&&typeof v==="object"?Object.fromEntries(Object.keys(v as Record<string,unknown>).sort().map(k=>[k,canonical((v as Record<string,unknown>)[k],d+1)])):v;
  // #780 本文ハッシュでは欠落扱いのID欄（空・非スカラー）を除く（表記違いの再送を同一視）。
  const hashInput = rawId === undefined && raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(obj).filter(([k, v]) => !((k === "event_id" || k === "id") && !usableId(v))))
    : raw;
  let rawJson=""; try{rawJson=JSON.stringify(canonical(hashInput))??"";}catch{rawJson="";} // #464 深いネスト/循環で落ちない
  // #496 idも安全な識別子だけ生で残し、それ以外（個人情報・長文・空白入り）はハッシュ化キーにする
  const idSafe = (typeof rawId === "string" || typeof rawId === "number")
    && /^[A-Za-z0-9._:-]{1,128}$/.test(String(rawId)) && scrubPiiText(String(rawId))===String(rawId);
  const plainId = idSafe ? `${type}:${rawId}` : null; // 従来形式（数値/文字列の表記揺れ再送も同一視）
  const id = plainId && plainId.length <= 200 ? plainId // #570 切り捨てで別IDが衝突しないよう長ければハッシュ化
    : (typeof rawId === "string" || typeof rawId === "number")
      ? `${type}:sha256:${createHash("sha256").update(`${typeof rawId}:${String(rawId)}`, "utf8").digest("hex")}`
      : rawJson ? `${type}:sha256:${createHash("sha256").update(rawJson,"utf8").digest("hex")}` : `${type}:sha256:${createHash("sha256").update(`${type}:${now.toISOString()}:${Math.random()}`,"utf8").digest("hex")}`;
  return { type, id, receivedAt: now.toISOString(), payload: summarizePayload(maskPiiDeep(raw)) }; // #860
}

/** HMAC-SHA256署名の検証（定数時間比較）。 */
export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!secret || !secret.trim() || !header) return false; // 判定75 空secretでは一致させない（無認証への倒れ防止）
  // 判定65: 前後空白・接頭辞の大文字・hexの大文字も受理する（比較自体は定数時間のまま）
  const trimmed = header.trim();
  const givenRaw = /^sha256=/i.test(trimmed) ? trimmed.slice("sha256=".length).trim() : trimmed;
  const given = /^[0-9a-fA-F]+$/.test(givenRaw) ? givenRaw.toLowerCase() : givenRaw;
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
  onEvent?: (event: WebhookEventSummary) => void | Promise<void>;
  /** #698 無認証を明示的に許す場合のみ true（既定は secret 必須）。 */
  allowUnauthenticated?: boolean;
  maxBodyBytes?: number;
  /** 判定74: リプレイ防止の鮮度窓（ms）。本文timestampがある場合のみ
   * 既定5分より古い・未来のイベントを拒否する。0で鮮度チェック無効。
   * 判定75: 署名対象外のtimestampヘッダは鮮度判定に使わない（本文優先）。 */
  replayWindowMs?: number;
  /** 判定75: 許可するHost（ホスト名または host:port）。ループバックは常に許可。
   * 非ループバックへバインドする場合は必須（未指定では起動しない）。 */
  allowedHosts?: string[];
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
  if (options.secret !== undefined && options.secret.trim() === "") throw new Error("Webhook secretが空です。空でない値を設定してください（無認証への倒れ防止）。"); // #290
  if (!options.secret && !options.allowUnauthenticated) throw new Error("Webhook受信には secret（BASE_MCP_WEBHOOK_SECRET）が必須です。無認証で起動しません。"); // #698
  // 判定74: 非ループバックへのバインドは警告し、無認証＋外部バインドは起動しない
  if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535)) throw new Error("Webhook受信ポートが不正です（0〜65535の整数で指定してください）。"); // 判定76
  if (options.host !== undefined && (typeof options.host !== "string" || options.host.trim() === "")) throw new Error("Webhook受信hostが空です。127.0.0.1等を明示してください（空hostは全インターフェースへバインドするため拒否します）。"); // 判定76
  if (options.replayWindowMs !== undefined && (!Number.isFinite(options.replayWindowMs) || options.replayWindowMs < 0)) throw new Error("Webhook受信の鮮度窓が不正です（0以上の有限値で指定してください）。"); // 判定76 NaNでリプレイ防止を無効化しない
  const bindHost = (options.host ?? "127.0.0.1").trim();
  const loopbackBind = /^(127\.0\.0\.1|localhost|::1|\[::1\])$/.test(bindHost);
  if (!loopbackBind && options.allowUnauthenticated && !options.secret) throw new Error("無認証のWebhook受信を非ループバックへバインドできません。secretを設定するか127.0.0.1へバインドしてください。");
  // 判定75: Host許可リストとバインド先を整合させる。非ループバックでは
  // 許可Hostを明示しないと全リクエストがHost検査で落ちる／検査を緩めると
  // DNSリバインディング対策が消えるため、allowedHosts必須で起動拒否する。
  const allowedHosts = new Set<string>();
  for (const h of options.allowedHosts ?? []) {
    const v = typeof h === "string" ? h.trim().toLowerCase() : "";
    if (!/^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:\d{1,5})?$/.test(v)) throw new Error("Webhook受信のallowedHostsが不正です（ホスト名または host:port で指定してください）。");
    allowedHosts.add(v);
  }
  if (!loopbackBind && allowedHosts.size === 0) throw new Error("Webhook受信を非ループバックへバインドする場合は allowedHosts（許可するHost）も指定してください。Host検査を緩めたままでは起動しません。");
  if (!loopbackBind) console.error("警告: Webhook受信を非ループバックへバインドします。署名検証・allowedHosts・ネットワーク側の制限を確認してください。");
  const replayWindowMs = options.replayWindowMs === undefined ? 5 * 60_000 : Math.max(0, Math.floor(options.replayWindowMs));
  const rateBuckets = new Map<string, { windowStart: number; count: number }>(); // 判定74 IP別レート制限
  const rateLimited = (ip: string): boolean => {
    const now = Date.now();
    if (rateBuckets.size >= 10_000) for (const [k, v] of rateBuckets) if (now - v.windowStart >= 60_000) rateBuckets.delete(k);
    const b = rateBuckets.get(ip);
    if (!b || now - b.windowStart >= 60_000) { if (!b && rateBuckets.size >= 10_000) return true; rateBuckets.set(ip, { windowStart: now, count: 1 }); return false; } // 判定76 IP別バケットの無制限増加を止める
    b.count++;
    return b.count > 300; // 300件/分/IP
  };
  const cache = options.cache ?? new WebhookEventCache();
  const maxBody = Number.isFinite(options.maxBodyBytes) && (options.maxBodyBytes as number) >= 1 ? Math.floor(options.maxBodyBytes as number) : 1_000_000; // #723 NaN/Infinityで無制限化しない
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? "").toLowerCase();
    const hostNoPort = host.replace(/:\d+$/, "");
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) && !allowedHosts.has(host) && !allowedHosts.has(hostNoPort)) return sendJson(res, 403, { error: "forbidden host" }); // #290 DNSリバインディング対策／判定67 IPv6ループバックも許可／判定75 allowedHosts明示分だけ追加許可
    if (String(req.headers["sec-fetch-site"] ?? "").toLowerCase() === "cross-site") return sendJson(res, 403, { error: "forbidden fetch site" }); // 判定68 ブラウザのクロスサイト遷移・送信を拒否する（正規Webhook送信者は付けない）
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, { ok: true }); // 判定74 件数を無認証で漏らさない
    }
    if (rateLimited(req.socket.remoteAddress ?? "unknown")) return sendJson(res, 429, { error: "rate limited" }); // 判定74
    if (req.method === "GET" && url.pathname === "/events") {
      if (req.headers.origin) return sendJson(res, 403, { error: "forbidden origin" }); // 判定67 ブラウザ経由の閲覧も拒否する（POST側と同基準）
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
    if (!/^application\/json\s*(;\s*charset=(utf-8|"utf-8"))?\s*$/i.test(String(req.headers["content-type"] ?? ""))) return sendJson(res, 415, { error: "content-type must be application/json" }); // #386/#496 厳密化（jsonx・他charsetを拒否）
    // 判定74: 認証前読取の最小化。本文を読む前に署名ヘッダの有無・形式と
    // Content-Length上限を確認し、不正なら本文を読まずに拒否する。
    const declaredLen = Number(req.headers["content-length"]);
    if (Number.isFinite(declaredLen) && declaredLen > maxBody) return sendJson(res, 413, { error: "payload too large" });
    if (options.secret) {
      const sig = String(req.headers["x-base-signature"] ?? req.headers["x-signature"] ?? "").trim();
      if (!/^(sha256=)?[0-9a-fA-F]{64}$/.test(sig)) return sendJson(res, 401, { error: "invalid signature" });
    }
    const chunks: Buffer[] = [];
    let size = 0; let oversized = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBody) { // #723 無言切断でなく413を返してから閉じる
        if (!oversized) { oversized = true; chunks.length = 0;
          if (!res.headersSent) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "payload too large" }), () => req.destroy()); }
          else req.destroy();
        }
      }
      else if (!oversized) chunks.push(chunk);
    });
    req.on("end", () => { if (oversized) return; try { // #464 ハンドラ例外でプロセスを落とさない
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
      // 判定74/75: リプレイ防止。鮮度は署名対象の本文timestamp/event_timestamp/
      // occurred_atだけで判定する。署名対象外のtimestampヘッダは攻撃者が
      // 付け替えられるため参考にしない（古い本文＋新しいヘッダで通さない。
      // 本文にtimestampが無い場合は鮮度判定なしで、重複はcache墓標で弾く）。
      if (replayWindowMs > 0) {
        const tsRaw = parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>).timestamp ?? (parsed as Record<string, unknown>).event_timestamp ?? (parsed as Record<string, unknown>).occurred_at : undefined;
        if (tsRaw !== undefined && tsRaw !== null && tsRaw !== "") {
          const tsNum = typeof tsRaw === "number" ? tsRaw : /^\d+(\.\d+)?$/.test(String(tsRaw).trim()) ? Number(tsRaw) : Date.parse(String(tsRaw));
          const tsMs = Number.isFinite(tsNum) ? (tsNum < 1e12 ? tsNum * 1000 : tsNum) : NaN;
          if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > replayWindowMs) return sendJson(res, 400, { error: "stale timestamp" });
        }
      }
      const event = summarizeEvent(parsed);
      const added = cache.add(event);
      if (added === "too_large") return sendJson(res, 413, { ok: false, error: "event too large to store", stored: false, duplicate: false, type: event.type }); // 保存不可を明示し onEvent も呼ばない
      if (added) { try{ const r=options.onEvent?.(event); if (r && typeof (r as Promise<void>).catch==="function") (r as Promise<void>).catch(()=>{}); }catch{/* 通知コールバック失敗で受信を落とさない */} } // #699 非同期例外も握る
      return sendJson(res, 200, { ok: true, duplicate: !added, stored: added, type: event.type });
    } catch { if(!res.headersSent) return sendJson(res, 400, { error: "invalid event" }); } }); // #464
    req.on("error", () => { if (!res.headersSent && !res.destroyed) sendJson(res, 400, { error: "request error" }); }); // #723
  });
  // 判定68: 遅い送信（slow-loris）・接続占有を上限で切る
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxConnections = 100;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8787, bindHost, () => {
      resolve({
        server,
        cache,
        port: () => (server.address() as { port: number }).port,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
