/** 日付引数の検証（#95）と JST 日付ユーティリティ（#96）。 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** 判定75 日時文字列に混入した不可視書式文字で日付を欠落にしない（epoch・数値・IDと同基準）。 */
const stripInvisible = (v: string): string => v.replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/gu, "");

/** UTC の年月日時分秒ミリ秒から epoch ms を作る。
 * Date.UTC は年 0〜99 を 1900〜1999 に読み替えるため、0099 年等では使わない（判定58）。 */
function utcMs(year: number, monthIndex: number, day: number, hh = 0, mi = 0, sec = 0, ms = 0): number {
  const d = new Date(0);
  d.setUTCHours(hh, mi, sec, ms);
  d.setUTCFullYear(year, monthIndex, day);
  return d.getTime();
}

/** 判定76 日付文字列の正規形（不可視書式文字・前後空白を除去）。
 * 期間比較・API送信・期間補完はこの正規形で行い、不可視混入で逆転検知や
 * 月計算（split("-") の NaN 化）を外さない。 */
export function normalizeDateString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = stripInvisible(value).trim();
  return t ? t : null;
}

/** YYYY-MM-DD 形式で、かつ実在する日付か（2026-02-30 等を弾く）。0099-01-01 も有効。 */
export function isValidDateString(value: string): boolean {
  if (typeof value !== "string") return false; // 判定76 非文字列で例外にしない
  const m = DATE_RE.exec(stripInvisible(value).trim()); // 判定75
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(utcMs(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** 開始日 <= 終了日 を検証する。片方だけの指定は許可。違反時は日本語エラー。 */
export function assertDateRange(from?: string, to?: string): void {
  if (from !== undefined && !isValidDateString(from)) {
    throw new Error(`開始日が実在しない日付です: ${from}（YYYY-MM-DDで指定してください）。`);
  }
  if (to !== undefined && !isValidDateString(to)) {
    throw new Error(`終了日が実在しない日付です: ${to}（YYYY-MM-DDで指定してください）。`);
  }
  if (from !== undefined && to !== undefined && normalizeDateString(from)! > normalizeDateString(to)!) { // 判定76 不可視混入の逆転期間も検知する
    throw new Error(`開始日（${from}）が終了日（${to}）より後になっています。期間の指定を確認してください。`);
  }
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 指定時刻の JST 日付（YYYY-MM-DD）。 */
export function jstToday(now: Date = new Date()): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error("基準日時が不正です（有効なDateを指定してください）。"); // 判定69
  const d = jstDateOf(now);
  if (d === null) throw new Error("基準日時が不正です（有効なDateを指定してください）。"); // 判定76 Date範囲端で null を文字列として返さない
  return d;
}

/** JST 日付文字列に日数を加算する。 */
export function addDaysToDateString(date: string, days: number): string {
  if (typeof date !== "string") throw new Error(`日付形式が不正です: ${date}`); // 判定76
  date = stripInvisible(date).trim(); // 判定75
  const m = /^(-?\d+)-(\d{2})-(\d{2})$/.exec(date); // 判定73 拡張年（10000-01-01等）の自前出力も再入力できる
  if (!m || dateStringMs(date) === null) throw new Error(`日付形式が不正です: ${date}`); // #613 実在しない日付を繰り上げない
  if (!Number.isInteger(days)) throw new Error(`加算日数は整数で指定してください: ${days}`); // 判定69 小数・NaNでInvalid time valueにしない
  const d = new Date(utcMs(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  // 判定70 巨大な日数で "0NaN-NaN-NaN" のような壊れた日付文字列を返さない
  if (Number.isNaN(d.getTime())) throw new Error(`加算日数が大きすぎます: ${days}`);
  return formatYmd(d);
}

/**
 * #613 厳密な日時解釈。
 * - 実在しない日付（2026-02-30）・不正な時刻は null（JS Date の繰り上げに頼らない）。
 * - TZなし日時（2026-12-10T23:30:00）は JST の壁時計として扱う（UTC解釈で翌日にずらさない）。
 * - 日付のみは JST のその日。Z・オフセット付きは実時刻から JST 日付へ変換する。
 */
const DATETIME_RE = /^(-?\d+)-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i; // 判定73 拡張年・時だけのオフセット（+09）も読む
/** 判定64 epochミリ秒として妥当な範囲（1990-01-01〜2100-01-01 UTC）。
 * 秒epoch・1・巨大値等の極端値は日時として扱わず、不正日時として開示側に回す。 */
export const EPOCH_MS_MIN = Date.UTC(1990, 0, 1);
export const EPOCH_MS_MAX = Date.UTC(2100, 0, 1);
export function parseEpochMs(value: unknown): number | null {
  const epochText = typeof value === "string" ? value.normalize("NFKC").replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/gu, "").trim() : "";
  const n = typeof value === "number" ? value
    : /^\d{12,14}$/.test(epochText) ? Number(epochText) : null; // 判定73 全角数字・不可視文字混入のepochも読む
  if (n === null || !Number.isFinite(n) || n < EPOCH_MS_MIN || n > EPOCH_MS_MAX) return null;
  return Math.trunc(n);
}
export function parseTimestampMs(value: unknown): number | null {
  if (value instanceof Date) { const t = value.getTime(); return Number.isNaN(t) ? null : t; }
  const epoch = parseEpochMs(value); // 判定64 epochミリ秒（数値・12〜14桁文字列）も日時として解釈する
  if (epoch !== null) return epoch;
  if (typeof value !== "string") return null;
  const s = stripInvisible(value.normalize("NFKC")).trim(); // 判定69 全角数字・区切り・コロンの日時も読む / 判定75 不可視混入も読む
  const dateOnlyMs = /^-?\d+-\d{2}-\d{2}$/.test(s) ? dateStringMs(s) : null; // 判定73 拡張年の日付のみも読む
  if (dateOnlyMs !== null) return dateOnlyMs - JST_OFFSET_MS; // JST 0時
  if (/^-?\d+-\d{2}-\d{2}$/.test(s)) return null; // 実在しない日付
  const m = DATETIME_RE.exec(s);
  if (!m) return null;
  const [, ys, mos, ds, hs, mis, ss, frac, tz] = m;
  if (dateStringMs(`${ys}-${mos}-${ds}`) === null) return null; // 判定73 拡張年でも実在日付だけ
  const hh = Number(hs), mi = Number(mis), sec = ss === undefined ? 0 : Number(ss);
  if (hh > 23 || mi > 59 || sec > 59) return null;
  // 判定58: 小数秒はミリ秒へ切り捨てる（.9999 を四捨五入して翌秒に繰り上げない）
  const ms = frac ? Number((frac + "000").slice(0, 3)) : 0;
  const wallUtc = utcMs(Number(ys), Number(mos) - 1, Number(ds), hh, mi, sec, ms);
  if (!tz) return wallUtc - JST_OFFSET_MS; // TZなし＝JST壁時計
  if (/^z$/i.test(tz)) return wallUtc;
  const tm = /^([+-])(\d{2})(?::?(\d{2}))?$/.exec(tz)!; // 判定73 +09 形式は分=0
  const oh = Number(tm[2]), om = tm[3] === undefined ? 0 : Number(tm[3]);
  // 判定58: 実在するUTCオフセット範囲（-12:00〜+14:00）のみ有効。+14:59 等は無効
  const offsetMinutes = (oh * 60 + om) * (tm[1] === "-" ? -1 : 1);
  if (om > 59 || offsetMinutes > 14 * 60 || offsetMinutes < -12 * 60) return null;
  const offset = offsetMinutes * 60_000;
  return wallUtc - offset;
}
/** 厳密解釈での JST 日付（YYYY-MM-DD）。不正・欠落は null。 */
/** 判定69 年10000以上でも "+010000-01" のような壊れた日付キーにしない。 */
function formatYmd(d: Date): string {
  const y = d.getUTCFullYear();
  const ys = y < 0 ? `-${String(-y).padStart(4, "0")}` : String(y).padStart(4, "0");
  return `${ys}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
export function jstDateOf(value: unknown): string | null {
  const t = parseTimestampMs(value);
  if (t === null) return null;
  const d = new Date(t + JST_OFFSET_MS);
  if (Number.isNaN(d.getTime())) return null; // 判定75 Date範囲端で "0NaN-NaN-NaN" を返さない
  return formatYmd(d);
}

/** 判定70 拡張年（10000-01-01 / -0001-01-01 等）の日付文字列も読める epoch ms。
 * jstDateOf が返す年10000以上の日付を slice/Date.parse 前提で壊さないための共通部品。
 * 実在しない日付は null。 */
export function dateStringMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(-?\d+)-(\d{2})-(\d{2})$/.exec(stripInvisible(value).trim()); // 判定75
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const t = utcMs(year, month - 1, day);
  const d = new Date(t);
  if (Number.isNaN(t) || d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return t;
}
/** 判定70 日付文字列同士の日数差（a-b）。拡張年でも NaN にしない。不正は null。 */
export function dateDiffDays(a: string, b: string): number | null {
  const ma = dateStringMs(a), mb = dateStringMs(b);
  return ma === null || mb === null ? null : Math.round((ma - mb) / 86_400_000);
}
/** 判定70 日付文字列の月キー（10000-01-01 → "10000-01"。slice(0,7) の "10000-0" 化防止）。 */
export function monthKeyOfDateString(value: string): string {
  const i = value.lastIndexOf("-");
  return i > 0 ? value.slice(0, i) : value;
}
