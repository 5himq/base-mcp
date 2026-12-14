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

import { readFileSync, statSync } from "node:fs";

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
  const suffix = alias.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  if (!/[A-Z0-9]/.test(suffix)) throw new Error("店舗名からトークン環境変数名を作れません（英数字を含む名前を指定してください）。"); // #567 接尾辞空
  return `BASE_MCP_TOKEN_${suffix}`;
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
    const entries = raw.split(",").map((s) => s.trim());
    if (entries.length > 50) throw new Error("BASE_MCP_PROFILES のプロファイル数が多すぎます（最大50件、値は表示しません）。"); // 判定74 件数上限
    if (entries.some((e) => !e)) throw new Error("BASE_MCP_PROFILES に空の定義があります（値は表示しません）。空要素・末尾カンマを取り除いてください。"); // #567 空定義
    for (const entry of entries) {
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
      if (!ENV_NAME_RE.test(tokenEnv) || !(tokenEnv==="BASE_ACCESS_TOKEN"||/^BASE_MCP_TOKEN_[A-Z0-9][A-Z0-9_]*$/.test(tokenEnv))) { // #271/#567 接尾辞空(BASE_MCP_TOKEN_)も不可
        throw new Error(
          `プロファイル "${name}" のトークン環境変数名が不正です（値は表示しません）。` + // #324
            "大文字英数字・アンダースコアの環境変数名を指定してください（トークンの値そのものは書かないでください）。",
        );
      }
      profiles.push({ name, tokenEnv, source: "profiles" });
    }
  } else {
    const shopsRaw = env.BASE_MCP_SHOPS?.trim();
    const aliases = shopsRaw ? shopsRaw.split(",").map((s) => s.trim()) : [];
    if (aliases.length > 50) throw new Error("BASE_MCP_SHOPS の店舗数が多すぎます（最大50件、値は表示しません）。"); // 判定74
    if (aliases.some((a) => !a)) throw new Error("BASE_MCP_SHOPS に空の定義があります（値は表示しません）。空要素・末尾カンマを取り除いてください。"); // #567 空定義
    for (const alias of aliases) {
      if (!PROFILE_NAME_RE.test(alias)) {
        throw new Error("BASE_MCP_SHOPS の店舗名が不正です（値は表示しません）。英数字・ハイフン・アンダースコア（64文字以内）で指定してください。"); // #324
      }
      profiles.push({ name: alias, tokenEnv: tokenEnvForAlias(alias), source: "shops" });
    }
  }
  const seen = new Set<string>(); const seenEnv = new Set<string>();
  for (const p of profiles) {
    const folded = p.name.toLowerCase(); // #567 大文字小文字違い(default/Default等)の衝突も拒否
    // #781 "Default"単独定義は暗黙defaultと併存してしまうため定義時点で拒否する（使うなら小文字"default"）。
    if (folded === "default" && p.name !== "default")
      throw new Error(`プロファイル名 "${p.name}" は暗黙の "default" と重複して衝突します。既定プロファイルとして定義する場合は小文字の "default" で指定してください。`);
    if (seen.has(folded)) throw new Error(`プロファイル名が重複しています: "${p.name}"（大文字小文字違いも重複として扱います）。`);
    seen.add(folded);
    if (seenEnv.has(p.tokenEnv)) throw new Error(`トークン環境変数名が衝突しています: "${p.tokenEnv}"。別店舗が同じトークンになるため定義を見直してください。`); // #271
    seenEnv.add(p.tokenEnv);
  }
  return profiles;
}

/** default を含む全プロファイル（default が明示定義済みならそれを使う）。
 * #567: 明示プロファイルが BASE_ACCESS_TOKEN を使う場合、暗黙defaultを足すと
 * 同一トークン（同一ショップ）が二重に並ぶため足さない。そのプロファイルが
 * default の実体として扱われる（findShopProfile("default") で引ける）。 */
export function allShopProfiles(env: NodeJS.ProcessEnv): ShopProfile[] {
  const defined = parseShopProfiles(env);
  if (defined.some((p) => p.name === "default")) return defined;
  if (defined.some((p) => p.tokenEnv === "BASE_ACCESS_TOKEN")) return defined;
  return [{ name: "default", tokenEnv: "BASE_ACCESS_TOKEN", source: "default" }, ...defined];
}

export function findShopProfile(env: NodeJS.ProcessEnv, name: string): ShopProfile | undefined {
  const all = allShopProfiles(env);
  const wanted = name.trim().toLowerCase(); // 判定75 重複判定が大文字小文字不問のため検索も一致させる
  return all.find((p) => p.name.toLowerCase() === wanted)
    ?? (wanted === "default" ? all.find((p) => p.tokenEnv === "BASE_ACCESS_TOKEN") : undefined); // #567 default実体
}

/** 起動直後（activeProfile="default"）に対応するプロファイル。#558/#559
 * 明示default（別env）・BASE_ACCESS_TOKENを使う明示プロファイル・暗黙defaultの順。 */
export function initialShopProfile(env: NodeJS.ProcessEnv): ShopProfile {
  return findShopProfile(env, "default") ?? { name: "default", tokenEnv: "BASE_ACCESS_TOKEN", source: "default" };
}

/** #666 初期クライアントの解決済みトークン（ファイル経由含む）との照合情報。
 * 値そのものは渡さず、一致判定関数だけを受け取る。 */
export interface InitialTokenRef {
  profileName: string;
  matches: (candidate: string | undefined) => boolean;
}
/** プロファイルの実効トークン値。BASE_ACCESS_TOKEN 未設定時は
 * BASE_ACCESS_TOKEN_FILE の中身も見る（#666 ファイル経由の同一トークン検出）。
 * 値は内部判定専用で、出力には決して含めない。 */
export function effectiveTokenValue(env: NodeJS.ProcessEnv, tokenEnv: string): string | undefined {
  const v = env[tokenEnv]?.trim();
  if (v) return v;
  if (tokenEnv === "BASE_ACCESS_TOKEN" && env.BASE_ACCESS_TOKEN_FILE) {
    // 判定60: 巨大ファイルは無制限に読まない（client側と同じ64KB上限）。
    try { const st = statSync(env.BASE_ACCESS_TOKEN_FILE); if (!st.isFile() || st.size > 65_536) return undefined; return readFileSync(env.BASE_ACCESS_TOKEN_FILE, "utf8").trim() || undefined; } catch { return undefined; } // 判定74 FIFO等の特殊ファイルで停止しない
  }
  return undefined;
}

/** 同一トークン値を複数プロファイルが共有していないか（#585）。
 * 値そのものは返さず、重複しているプロファイル名の組だけを返す。
 * 同じ値＝同じショップのため、二重計上・誤ラベルの原因になる。
 * #666 トークンファイル経由・初期クライアント解決済みトークンも判定に含める。 */
export function duplicateTokenProfiles(env: NodeJS.ProcessEnv, initial?: InitialTokenRef): string[][] {
  const byValue = new Map<string, string[]>();
  const profiles = allShopProfiles(env);
  for (const p of profiles) {
    const v = effectiveTokenValue(env, p.tokenEnv);
    if (!v) continue;
    const names = byValue.get(v) ?? [];
    names.push(p.name);
    byValue.set(v, names);
  }
  const groups = [...byValue.values()].filter((names) => names.length > 1);
  if (initial) {
    // 初期プロファイルのenvに値が無くても（ファイル・明示トークン）、
    // 同値の他プロファイルを重複として拾う。
    const dupWithInitial = profiles
      .filter((p) => p.name !== initial.profileName && initial.matches(effectiveTokenValue(env, p.tokenEnv)))
      .map((p) => p.name);
    if (dupWithInitial.length > 0 && !groups.some((g) => g.includes(initial.profileName))) {
      groups.push([initial.profileName, ...dupWithInitial]);
    }
  }
  return groups;
}

/** 一覧表示用。トークンの有無だけを返し、値は決して返さない。 */
export function describeShopProfiles(env: NodeJS.ProcessEnv, activeName: string, initial?: InitialTokenRef) {
  const dupNames = new Set(duplicateTokenProfiles(env, initial).flat());
  return allShopProfiles(env).map((p) => ({
    name: p.name,
    token_env: p.tokenEnv,
    token_present: Boolean(effectiveTokenValue(env, p.tokenEnv)), // #666 ファイル経由も有りと表示
    active: p.name.toLowerCase() === activeName.trim().toLowerCase() || (activeName.trim().toLowerCase() === "default" && p.tokenEnv === "BASE_ACCESS_TOKEN" && !allShopProfiles(env).some((q) => q.name === "default")), // #567 default実体をactive表示／判定76 検索と同じく大文字小文字不問
    source: p.source,
    duplicate_token: dupNames.has(p.name), // #585 値は出さず重複の有無だけ
  }));
}
