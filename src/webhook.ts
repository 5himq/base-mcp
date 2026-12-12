/**
 * Slack / Discord Incoming Webhook への通知送信。
 * URLは環境変数 BASE_MCP_WEBHOOK_URL のみから読む。URL自体は戻り値・エラーに含めない。
 */

export async function sendWebhook(text: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const url = process.env.BASE_MCP_WEBHOOK_URL;
  if (!url) {
    throw new Error(
      "BASE_MCP_WEBHOOK_URLが未設定です。Slack/DiscordのIncoming Webhook URLを環境変数に設定してください（dry_run=trueで本文だけ確認できます）。",
    );
  }
  const isDiscord = url.includes("discord.com") || url.includes("discordapp.com");
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(isDiscord ? { content: text } : { text }),
  });
  if (!res.ok) throw new Error(`Webhook送信失敗: HTTP ${res.status}`);
}
