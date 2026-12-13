/** 日付引数の検証（#95）と JST 日付ユーティリティ（#96）。 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD 形式で、かつ実在する日付か（2026-02-30 等を弾く）。 */
export function isValidDateString(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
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
  if (from !== undefined && to !== undefined && from > to) {
    throw new Error(`開始日（${from}）が終了日（${to}）より後になっています。期間の指定を確認してください。`);
  }
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 指定時刻の JST 日付（YYYY-MM-DD）。 */
export function jstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** JST 日付文字列に日数を加算する。 */
export function addDaysToDateString(date: string, days: number): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`日付形式が不正です: ${date}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return d.toISOString().slice(0, 10);
}
