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
/** #291: boolean系envの不正値（yes/on/off等）を黙って無効化しないための検証。 */
export const BOOLEAN_ENV_KEYS = [
  "BASE_MCP_CACHE","BASE_MCP_DISABLE_ELICITATION","BASE_MCP_ENABLE_DELETE",
  "BASE_MCP_ENABLE_DISPATCH_CANCEL","BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE",
  "BASE_MCP_ENABLE_PUBLISH","BASE_MCP_ENABLE_WRITE","BASE_MCP_MASK_PII",
  "BASE_MCP_MOCK","BASE_MCP_READONLY","BASE_MCP_UNMASK",
] as const;
export function invalidBooleanEnv(env: Record<string,string|undefined>): string[] {
  return BOOLEAN_ENV_KEYS.filter(k => {
    const v = env[k]; if (v === undefined || v.trim() === "") return false;
    return !["1","true","0","false"].includes(v.trim().toLowerCase());
  });
}
export function assertBooleanEnv(env: Record<string,string|undefined>): void {
  const bad = invalidBooleanEnv(env);
  if (bad.length) throw new Error(`環境変数の値が不正です: ${bad.join(", ")}。1/true（有効）か 0/false（無効）で指定してください（安全モードの無言無効化防止）。`);
}
