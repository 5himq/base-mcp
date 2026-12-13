/**
 * Slack / Discord Incoming Webhook への通知送信（#86、#87）。
 * URLは環境変数 BASE_MCP_WEBHOOK_URL のみから読む。URL自体は戻り値・エラーに含めない。
 * - URL判定は厳密化: https かつ Slack/Discord の公式ホスト・パスだけ許可
 *   （SSRF・誤送信防止。任意URLへの送信はしない）
 * - メンション無効化: Discordは allowed_mentions parse=[]、本文中の
 *   @everyone / @here / <!channel> 等も無効化する
 * - 長文は上限内に分割して順に送る（Discord 2000字 / Slack 4000字目安）
 * - 送信タイムアウト付き
 */

export type WebhookKind = "discord" | "slack";

/** Webhook URLを検証して種別を返す。不正なら日本語エラー（URL値は含めない）。 */
export function classifyWebhookUrl(raw: string): WebhookKind {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("BASE_MCP_WEBHOOK_URL の形式が正しくありません。Slack/DiscordのIncoming Webhook URLを設定してください。");
  }
  if (url.username || url.password || (url.port && url.port!=="443") || url.search || url.hash) { // #369
    throw new Error("BASE_MCP_WEBHOOK_URL は userinfo・非443ポート・クエリ・フラグメントを含められません。公式のIncoming Webhook URLを設定してください。");
  }
  if (url.protocol !== "https:") {
    throw new Error("BASE_MCP_WEBHOOK_URL は https のURLだけ許可します。Slack/DiscordのIncoming Webhook URLを設定してください。");
  }
  const host = url.hostname.toLowerCase();
  if ((host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com")) &&
      url.pathname.startsWith("/api/webhooks/")) {
    return "discord";
  }
  if (host === "hooks.slack.com" && url.pathname.startsWith("/services/")) {
    return "slack";
  }
  throw new Error(
    "BASE_MCP_WEBHOOK_URL は Slack（hooks.slack.com/services/…）または Discord（discord.com/api/webhooks/…）の" +
    "Incoming Webhook URLだけ許可します。任意のURLへの送信はしません。",
  );
}

/** メンション記法を無効化する（商品名等に混ざっても全員通知にならない）。 */
export function neutralizeMentions(text: string): string {
  return text
    .replace(/@(everyone|here)\b/gi, "@\u200b$1")
    .replace(/<!(channel|here|everyone)>/gi, "<\u200b!$1>")
    .replace(/<@([!&]?\d+)>/g, "<\u200b@$1>")
    .replace(/<#(\d+)>/g, "<\u200b#$1>")
    .replace(/<@([UW][A-Z0-9]+)>/g, "<\u200b@$1>") // #369 Slack user
    .replace(/<!subteam\^([A-Z0-9]+)(\|[^>]*)?>/g, "<\u200b!subteam^$1$2>") // #369 Slack group
    .replace(/@(channel|here|everyone)\b/gi, "@\u200b$1"); // #369 Slack全体
}

/** 長文を上限文字数以内に分割する（改行優先、1行が長い場合は強制分割）。 */
export function splitWebhookText(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.5) cut = limit;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

export async function sendWebhook(
  text: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<{ kind: WebhookKind; chunks: number }> {
  const url = process.env.BASE_MCP_WEBHOOK_URL;
  if (!url) {
    throw new Error(
      "BASE_MCP_WEBHOOK_URLが未設定です。Slack/DiscordのIncoming Webhook URLを環境変数に設定してください（dry_run=trueで本文だけ確認できます）。",
    );
  }
  const kind = classifyWebhookUrl(url);
  const safeText = neutralizeMentions(text);
  const limit = kind === "discord" ? 1900 : 3900;
  const chunks = splitWebhookText(safeText, limit);
  for (const chunk of chunks) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          kind === "discord"
            ? { content: chunk, allowed_mentions: { parse: [] } }
            : { text: chunk },
        ),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
      throw new Error(timedOut
        ? `Webhook送信がタイムアウトしました（${Math.round(timeoutMs / 1000)}秒）。通知が届いたかどうか不明なため、再送前に通知先を確認してください。`
        : `Webhook送信に失敗しました: ${(e as Error).message}`);
    }
    if (!res.ok) throw new Error(`Webhook送信失敗: HTTP ${res.status}`);
  }
  return { kind, chunks: chunks.length };
}
