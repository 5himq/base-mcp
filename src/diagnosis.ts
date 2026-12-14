/**
 * セットアップ診断（setup_diagnosis）の純粋ロジック。
 *
 * トークンの値・ショップ名・メールアドレス等の個人情報は入力にも出力にも含めない。
 * 接続確認の結果は「成否とHTTPステータス」だけを受け取り、失敗理由を分類して
 * 次の一手（切り分け）を日本語で返す。APIレスポンス本文やエラーメッセージ原文は
 * 個人情報を含みうるため、ここへ渡さないこと。
 */

export type SetupFailureCategory =
  | "ok"
  | "not_checked"
  | "token_missing"
  | "unauthorized"
  | "forbidden_scope_possible"
  | "rate_limited"
  | "api_error"
  | "network_error"
  | "unexpected_error";

export interface SetupProbeResult {
  /** 接続確認（読み取りAPI 1件）を実行したか。 */
  checked: boolean;
  /** 成功したか。未確認時は null。 */
  ok: boolean | null;
  /** HTTPステータス。接続失敗（応答なし）は 0、未確認は null。 */
  status: number | null;
}

export interface SetupConfigSnapshot {
  /** クライアントにトークンが渡っているか（値そのものは含めない）。 */
  tokenPresentInClient: boolean;
  /** 環境変数 BASE_ACCESS_TOKEN が設定されているか（値そのものは含めない）。 */
  tokenEnvPresent: boolean;
  writeEnabled: boolean;
  unmaskEnabled: boolean;
  /** 有効化されている危険操作グループ名（例: delete）。 */
  dangerGroupsEnabled: string[];
  webhookConfigured: boolean;
  multiShopAliasCount: number;
  multiShopMissingTokenCount: number;
  /** 同一トークン値を共有するプロファイル名の組（#585、値なし）。 */
  duplicateTokenProfileGroups?: string[][];
}

export interface SetupFinding {
  level: "ok" | "warn" | "error";
  code: string;
  message: string;
  next_action: string | null;
}

export interface SetupDiagnosis {
  /** 読み取り利用の準備が整っているか（トークンあり＋接続確認成功、または未確認時はトークンあり）。 */
  ready_for_read: boolean;
  token: {
    present_in_client: boolean;
    env_present: boolean;
    value_disclosed: false;
  };
  connection: {
    checked: boolean;
    ok: boolean | null;
    endpoint: string;
    status: number | null;
    category: SetupFailureCategory;
    /** 接続確認で実際に確認できたスコープ（GET /api/user 成功時の user.read のみ）。 */
    scopes_confirmed: string[];
    /** 利用予定だがこの診断では未確認のスコープ。不足とは限らない。 */
    scopes_not_verified: string[];
  };
  configuration: {
    write_enabled: boolean;
    unmask_enabled: boolean;
    danger_groups_enabled: string[];
    webhook_configured: boolean;
    multi_shop_alias_count: number;
    multi_shop_missing_token_count: number;
    duplicate_token_profiles: string[][];
  };
  findings: SetupFinding[];
  next_steps: string[];
  note: string;
}

/** HTTPステータス（0=応答なし）から失敗理由を分類する。 */
export function classifySetupStatus(status: number | null): SetupFailureCategory {
  if (status === null) return "not_checked";
  if (status >= 200 && status < 300) return "ok";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden_scope_possible";
  if (status === 429) return "rate_limited";
  if (status === 0) return "network_error";
  if (status >= 500) return "api_error";
  return "unexpected_error";
}

const FAILURE_GUIDANCE: Record<Exclude<SetupFailureCategory, "ok" | "not_checked">, { message: string; next: string }> = {
  token_missing: {
    message: "トークンがクライアントに渡っていません。",
    next: "BASE Developers で Personal Access Token を発行し、MCPクライアント設定の環境変数 BASE_ACCESS_TOKEN に設定して、クライアントを再起動してください。",
  },
  unauthorized: {
    message: "認証に失敗しました（401）。トークンの有効期限切れ・失効・貼り付けミスの可能性があります。",
    next: "BASE Developers でトークンの状態を確認し、必要なら新しいトークンを発行して BASE_ACCESS_TOKEN を差し替え、クライアントを再起動してください。前後の空白や引用符の混入も確認してください。",
  },
  forbidden_scope_possible: {
    message: "権限エラーです（403）。トークンに user.read スコープが不足している可能性があります。",
    next: "スコープは発行後に変更できません。user.read（読み取り利用なら items.read / orders.read も）を含む新しいトークンを発行して差し替えてください。",
  },
  rate_limited: {
    message: "レート制限に達しています（429）。設定自体は正しい可能性があります。",
    next: "しばらく待ってから setup_diagnosis を再実行してください。短時間に何度も診断や一括取得を繰り返さないでください。",
  },
  api_error: {
    message: "BASE API 側でエラーが発生しています（5xx）。設定の問題とは限りません。",
    next: "時間をおいて再実行してください。続く場合は BASE の障害情報を確認してください。",
  },
  network_error: {
    message: "BASE API へ接続できませんでした（応答なし）。ネットワーク・プロキシ・DNSの問題の可能性があります。",
    next: "インターネット接続と、社内ネットワーク等のプロキシ設定を確認してから再実行してください。",
  },
  unexpected_error: {
    message: "想定外の応答で接続確認に失敗しました。",
    next: "時間をおいて再実行し、続く場合は get_shop のエラー文とあわせて切り分けてください（トークンの値は共有しないでください）。",
  },
};

export function buildSetupDiagnosis(
  config: SetupConfigSnapshot,
  probe: SetupProbeResult,
  intendedScopes: string[] = [],
): SetupDiagnosis {
  const findings: SetupFinding[] = [];
  const category: SetupFailureCategory = !config.tokenPresentInClient
    ? "token_missing"
    : probe.checked
      ? classifySetupStatus(probe.status)
      : "not_checked";
  const scopesConfirmed = category === "ok" ? ["user.read"] : [];
  const scopesNotVerified = [...new Set(intendedScopes)].filter((s) => !scopesConfirmed.includes(s));

  if (!config.tokenPresentInClient) {
    findings.push({ level: "error", code: "token_missing", ...splitGuidance("token_missing") });
  } else if (!config.tokenEnvPresent) {
    findings.push({
      level: "warn",
      code: "token_env_not_visible",
      message: "クライアントにはトークンが渡っていますが、現在のプロセス環境では BASE_ACCESS_TOKEN が見えません（起動後に環境が変わった、またはプログラムから直接渡された可能性があります）。",
      next_action: "通常のMCPクライアント経由の起動では設定ファイルの env に BASE_ACCESS_TOKEN を書いてください。再起動後にこの警告が消えるか確認してください。",
    });
  } else {
    findings.push({
      level: "ok",
      code: "token_present",
      message: "トークンは設定されています（値は表示しません）。",
      next_action: null,
    });
  }

  if (category === "ok") {
    findings.push({
      level: "ok",
      code: "connection_ok",
      message: "接続確認に成功しました。user.read スコープで読み取れることを確認済みです。",
      next_action: null,
    });
  } else if (category === "not_checked") {
    findings.push({
      level: "warn",
      code: "connection_not_checked",
      message: "接続確認は実行していません（check_connection=false）。トークンの有効性とスコープは未確認です。",
      next_action: "check_connection=true（既定）で再実行すると、読み取りAPIを1件だけ呼んで確認します。",
    });
  } else if (category !== "token_missing") {
    findings.push({ level: "error", code: category, ...splitGuidance(category) });
  }

  if (scopesNotVerified.length > 0 && category === "ok") {
    findings.push({
      level: "warn",
      code: "scopes_not_verified",
      message: `利用予定スコープのうち ${scopesNotVerified.join(" / ")} はこの診断では未確認です（不足しているとは限りません。診断は読み取りAPI 1件だけを呼ぶため、user.read 以外は確認しません）。`,
      next_action: "該当ツールで403が出た場合は、そのスコープを含む新しいトークンを発行してください。スコープは発行後に変更できません。",
    });
  }
  if (config.writeEnabled) {
    findings.push({
      level: "warn",
      code: "write_enabled",
      message: "書き込みが有効です（BASE_MCP_ENABLE_WRITE=1）。書き込み系スコープの有無はこの診断では未確認です。",
      next_action: "不要なときは BASE_MCP_ENABLE_WRITE を外してください。実行には各ツールの confirm:true も必要です。",
    });
  }
  if (config.dangerGroupsEnabled.length > 0) {
    findings.push({
      level: "warn",
      code: "danger_groups_enabled",
      message: `危険操作グループが有効です: ${config.dangerGroupsEnabled.join(" / ")}。`,
      next_action: "使うときだけ有効化し、終わったら環境変数を外してください。",
    });
  }
  if (config.unmaskEnabled) {
    findings.push({
      level: "warn",
      code: "unmask_enabled",
      message: "個人情報マスキング解除が許可されています（BASE_MCP_UNMASK=1）。",
      next_action: "発送作業など必要なときだけ有効化してください。",
    });
  }
  for (const group of config.duplicateTokenProfileGroups ?? []) { // #585
    findings.push({
      level: "warn",
      code: "duplicate_token_profiles",
      message: `プロファイル ${group.join(" / ")} が同一のトークン値を共有しています（同じショップとして二重計上・誤ラベルの原因になります。値は表示しません）。`,
      next_action: "店舗ごとに別のトークンを設定するか、不要なプロファイル定義を外してください。",
    });
  }
  if (config.multiShopMissingTokenCount > 0) {
    findings.push({
      level: "error",
      code: "multi_shop_token_missing",
      message: `多店舗設定のうち ${config.multiShopMissingTokenCount} 店舗分のトークン環境変数が未設定です（店舗名と値は表示しません）。`,
      next_action: "BASE_MCP_SHOPS の各エイリアスに対応する BASE_MCP_TOKEN_<エイリアス大文字> を設定してください。",
    });
  }

  const nextSteps = findings
    .filter((f) => f.level !== "ok" && f.next_action)
    .map((f) => f.next_action as string);
  if (nextSteps.length === 0) {
    nextSteps.push("セットアップは完了しています。get_shop や list_items で読み取りを試してください。");
  }

  return {
    ready_for_read:
      config.tokenPresentInClient &&
      config.multiShopMissingTokenCount === 0 &&
      (category === "ok" || category === "not_checked"),
    token: {
      present_in_client: config.tokenPresentInClient,
      env_present: config.tokenEnvPresent,
      value_disclosed: false,
    },
    connection: {
      checked: probe.checked,
      ok: probe.ok,
      endpoint: "GET /api/user",
      status: probe.status,
      category,
      scopes_confirmed: scopesConfirmed,
      scopes_not_verified: scopesNotVerified,
    },
    configuration: {
      write_enabled: config.writeEnabled,
      unmask_enabled: config.unmaskEnabled,
      danger_groups_enabled: config.dangerGroupsEnabled,
      webhook_configured: config.webhookConfigured,
      multi_shop_alias_count: config.multiShopAliasCount,
      multi_shop_missing_token_count: config.multiShopMissingTokenCount,
      duplicate_token_profiles: config.duplicateTokenProfileGroups ?? [],
    },
    findings,
    next_steps: nextSteps,
    note: "トークンの値・ショップ名・メールアドレス等の個人情報は返しません。接続確認は読み取りAPI（GET /api/user）を1件だけ呼び、レスポンス本文は破棄します。手順の全体像は docs/setup-guide.md を参照してください。",
  };
}

function splitGuidance(category: Exclude<SetupFailureCategory, "ok" | "not_checked">) {
  const g = FAILURE_GUIDANCE[category];
  return { message: g.message, next_action: g.next };
}
