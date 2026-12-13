/**
 * マルチショッププロファイル定義（#50）。
 *
 * プロファイルは「名前 → トークンを入れた環境変数名」の対応だけを持つ。
 * トークンの値自体はこのモジュールにもツール出力にも一切保持・表示しない。
 *
 * 定義方法（優先順）:
 * 1. BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB"
 * 2. 既存の BASE_MCP_SHOPS="main,sub"（トークンは BASE_MCP_TOKEN_<名前大文字>）
 * どちらも未設定なら、既定トークン（BASE_ACCESS_TOKEN）の "default" のみ。
 */

export interface ShopProfile {
  name: string;
  /** トークン値を入れる環境変数の名前（値そのものではない）。 */
  tokenEnv: string;
  source: "profiles" | "shops" | "default";
}

const PROFILE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const ENV_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

/** 既存 multi_shop_summary と同じ規則でエイリアスから環境変数名を作る。 */
export function tokenEnvForAlias(alias: string): string {
  return `BASE_MCP_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** プロファイルが明示定義されているか（書き込み時の confirm_profile 必須化の判定）。 */
export function profilesConfigured(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.BASE_MCP_PROFILES?.trim() || env.BASE_MCP_SHOPS?.trim());
}

/**
 * 明示定義されたプロファイル一覧を返す（default は含まない）。
 * 形式不正・重複は日本語エラーにする（値は含めない）。
 */
export function parseShopProfiles(env: NodeJS.ProcessEnv): ShopProfile[] {
  const raw = env.BASE_MCP_PROFILES?.trim();
  const profiles: ShopProfile[] = [];
  if (raw) {
    for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
      const eq = entry.indexOf("=");
      if (eq <= 0) {
        throw new Error(
          "BASE_MCP_PROFILES の形式が正しくありません（値は表示しません）。" + // #324
            "「名前=トークンの環境変数名」をカンマ区切りで指定してください（例: main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB）。",
        );
      }
      const name = entry.slice(0, eq).trim();
      const tokenEnv = entry.slice(eq + 1).trim();
      if (!PROFILE_NAME_RE.test(name)) {
        throw new Error("プロファイル名が不正です（値は表示しません）。英数字・ハイフン・アンダースコア（64文字以内）で指定してください。"); // #324
      }
      if (!ENV_NAME_RE.test(tokenEnv) || !(tokenEnv==="BASE_ACCESS_TOKEN"||tokenEnv.startsWith("BASE_MCP_TOKEN_"))) { // #271 任意env送信防止
        throw new Error(
          `プロファイル "${name}" のトークン環境変数名が不正です（値は表示しません）。` + // #324
            "大文字英数字・アンダースコアの環境変数名を指定してください（トークンの値そのものは書かないでください）。",
        );
      }
      profiles.push({ name, tokenEnv, source: "profiles" });
    }
  } else {
    const aliases = (env.BASE_MCP_SHOPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    for (const alias of aliases) {
      if (!PROFILE_NAME_RE.test(alias)) {
        throw new Error("BASE_MCP_SHOPS の店舗名が不正です（値は表示しません）。英数字・ハイフン・アンダースコア（64文字以内）で指定してください。"); // #324
      }
      profiles.push({ name: alias, tokenEnv: tokenEnvForAlias(alias), source: "shops" });
    }
  }
  const seen = new Set<string>(); const seenEnv = new Set<string>();
  for (const p of profiles) {
    if (seen.has(p.name)) throw new Error(`プロファイル名が重複しています: "${p.name}"。`);
    seen.add(p.name);
    if (seenEnv.has(p.tokenEnv)) throw new Error(`トークン環境変数名が衝突しています: "${p.tokenEnv}"。別店舗が同じトークンになるため定義を見直してください。`); // #271
    seenEnv.add(p.tokenEnv);
  }
  return profiles;
}

/** default を含む全プロファイル（default が明示定義済みならそれを使う）。 */
export function allShopProfiles(env: NodeJS.ProcessEnv): ShopProfile[] {
  const defined = parseShopProfiles(env);
  if (defined.some((p) => p.name === "default")) return defined;
  return [{ name: "default", tokenEnv: "BASE_ACCESS_TOKEN", source: "default" }, ...defined];
}

export function findShopProfile(env: NodeJS.ProcessEnv, name: string): ShopProfile | undefined {
  return allShopProfiles(env).find((p) => p.name === name);
}

/** 一覧表示用。トークンの有無だけを返し、値は決して返さない。 */
export function describeShopProfiles(env: NodeJS.ProcessEnv, activeName: string) {
  return allShopProfiles(env).map((p) => ({
    name: p.name,
    token_env: p.tokenEnv,
    token_present: Boolean(env[p.tokenEnv]?.trim()),
    active: p.name === activeName,
    source: p.source,
  }));
}
