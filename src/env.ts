/** 環境変数フラグの判定（#91）。"1" と "true"（大文字小文字不問）のみ有効。 */
export function envFlag(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim().toLowerCase();
  return v === "1" || v === "true";
}

/** 明示的な無効化（"0" / "false"）の判定。 */
export function envDisabled(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim().toLowerCase();
  return v === "0" || v === "false";
}
