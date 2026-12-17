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

import { createHash } from "node:crypto";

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
  // 判定60: *.discord.com全般ではなく既知のWebhookホストだけを許可する。
  if ((host === "discord.com" || host === "discordapp.com" || host === "canary.discord.com" || host === "ptb.discord.com") &&
      /^\/api\/webhooks\/\d{1,32}\/[A-Za-z0-9_-]{1,256}\/?$/.test(url.pathname)) { // #570/#722 IDは数字・トークンは安全文字のみ（%2f等の符号化区切りを弾く）
    return "discord";
  }
  if (host === "hooks.slack.com" && /^\/services\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/?$/.test(url.pathname)) { // #722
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
    // 判定63: 双方向制御・不可視文字による表示偽装を除去する（無効化用ゼロ幅はこの後に挿入）
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g, "")
    // #864 リンク注入の無効化: Markdown [label](url) / [label][ref] は ] と ( の間に
    // ゼロ幅を入れてリンク化を止め、Slack/Discordの <url|label>・<url> は < 直後に
    // ゼロ幅を入れて止める（表示文字列自体は残す）。
    .replace(/\]\(([^)\n]*)\)/g, "]\u200b($1)")
    .replace(/\]\[([^\]\n]*)\]/g, "]\u200b[$1]")
    .replace(/<((?:https?|mailto):[^>\s|]+)(\|[^>]*)?>/gi, "<\u200b$1$2>")
    .replace(/@(everyone|here)\b/gi, "@\u200b$1")
    // #592 ラベル付き形式 <@U123|taro> <!everyone|..> <@&123|role> <#123|ch> も無効化する。
    // Slackリンク <https://..|label> は #864 で上記により無効化済み。
    .replace(/<([@!#][^>\s|]+)(\|[^>]*)?>/g, "<\u200b$1$2>")
    .replace(/@(channel|here|everyone|all)\b/gi, "@\u200b$1") // #369 Slack全体／判定73 @allも全体メンション様式として無効化
    // 判定60: 裸URL（https://…／www.…）もDiscord/Slackでクリック可能なリンクになるため、
    // スキーム直後にゼロ幅を入れてリンク化を止める（表示文字列自体は残す）。
    .replace(/\b(https?|ftp):\/\//gi, "$1:\u200b//")
    .replace(/\bmailto:/gi, "mailto:\u200b")
    .replace(/\b(tel|sms|callto):/gi, "$1:\u200b") // 判定62 電話・SMSスキームのリンク化も止める
    // 判定61: Discord招待リンク（discord.gg/…・discord.com/invite/…）もリンク化を止める
    .replace(/\bdiscord\.gg\//gi, "discord\u200b.gg/")
    .replace(/\bdiscord(?:app)?\.com\/invite\//gi, "discord\u200b.com/invite/")
    .replace(/\bwww\./gi, "www\u200b.")
    // 判定63: 危険・アプリ起動スキームと招待/短縮リンク、Slack形式<ドメイン|ラベル>もリンク化を止める
    .replace(/\b(javascript|file|ssh|git|chrome|view-source|intent|market|discord|slack|line|tg|whatsapp|facetime|skype|blob|about|ms-excel|ms-word|ms-powerpoint|zoommtg|zoomus|webcal|feed|magnet|steam|obsidian|vscode|bitcoin|ethereum|payto|imessage|signal|viber|msteams|ws|wss|chrome-extension|moz-extension|safari-extension|ms-settings|calculator|android-app|ios-app|filesystem|microsoft-edge):(?=\S)/gi, "$1:\u200b") // 判定65/66 アプリ起動・決済スキーム、招待・短縮ドメイン／判定67 接続・拡張・OS設定スキーム
    .replace(/\bdata:(?=(?:text|image|application)\/|;base64)/gi, "data:\u200b")
    .replace(/\b(dsc\.gg|t\.me|telegram\.me|chat\.whatsapp\.com|line\.me|wa\.me|signal\.group|bit\.ly|t\.co|tinyurl\.com|rb\.gy|cutt\.ly|is\.gd|ow\.ly|buff\.ly|goo\.gl|shorturl\.at|rebrand\.ly|s\.id|x\.gd|lnkd\.in|amzn\.to|youtu\.be|discord\.media|discord\.new|discord\.gift|dis\.gd|telegram\.dog|matrix\.to|short\.io|t\.ly|v\.gd|dub\.sh|clck\.ru|vk\.cc|join\.skype\.com)\//gi, "$1\u200b/")
    .replace(/<([a-z0-9-]+\.[a-z]{2,}[^>\s|]*)(\|[^>]*)?>/gi, "<\u200b$1$2>")
    // 判定68: アプリ起動スキーム・決済/招待/ファイル共有の裸ドメイン・メール自動リンクも止める
    .replace(/\b(spotify|geo|maps|comgooglemaps|waze|uber|lyft|airbnb|messenger|fb-messenger|instagram|twitter|youtube|twitch|soundcloud|deezer|tidal|audible|kindle|evernote|onenote|notion|todoist|wechat|kakaotalk|zalo|apple-music|itms-apps|itms):(?=\S)/gi, "$1:\u200b")
    .replace(/\b(paypal\.me|venmo\.com|cash\.app|ko-fi\.com|patreon\.com|forms\.gle|lin\.ee|meet\.google\.com|zoom\.us|teams\.microsoft\.com|drive\.google\.com|docs\.google\.com|dropbox\.com|wetransfer\.com|mega\.nz|mediafire\.com|file\.io|transfer\.sh|pastebin\.com|hastebin\.com|rentry\.co|calendly\.com|typeform\.com|gofundme\.com|onlyfans\.com|twitch\.tv|snapchat\.com|qr\.paypay\.ne\.jp|app\.adjust\.com)\//gi, "$1\u200b/")
    .replace(/<([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>/g, "<\u200b$1>")
    // 判定69: 会議・通信・決済アプリの起動スキームと開発/共有サービスの裸ドメインも止める
    .replace(/\b(webex|gotomeeting|sip|sips|xmpp|irc|ircs|sftp|paypay|rakutenpay|linepay|merpay|aupay|dpay|suica|pasmo|nanaco|waon|edy|quicpay):(?=\S)/gi, "$1:\u200b")
    .replace(/\b(github\.com|gitlab\.com|bitbucket\.org|npmjs\.com|pypi\.org|hub\.docker\.com|huggingface\.co|kaggle\.com|colab\.research\.google\.com|jsfiddle\.net|codepen\.io|replit\.com|glitch\.com|codesandbox\.io|stackblitz\.com|observablehq\.com|airtable\.com|notion\.so|figma\.com|miro\.com|canva\.com|slideshare\.net|speakerdeck\.com|scribd\.com|arxiv\.org|doi\.org|orcid\.org|scholar\.google\.com|pubmed\.ncbi\.nih\.gov)\//gi, "$1\u200b/")
    // 判定70: 設計/決済/遠隔操作/接続系アプリ起動スキームとSNS・EC・検索の裸ドメインも止める
    .replace(/\b(figma|miro|canva|airtable|github|gitlab|bitbucket|venmo|cashapp|zelle|wise|revolut|anydesk|teamviewer|rdp|vnc|telnet|ldap|ldaps|postgres|postgresql|mysql|redis|mongodb|amqp|teams|zoom|meet):(?=\S)/gi, "$1:\u200b")
    .replace(/\b(youtube\.com|x\.com|twitter\.com|instagram\.com|facebook\.com|tiktok\.com|reddit\.com|linkedin\.com|amazon\.co\.jp|amazon\.com|rakuten\.co\.jp|mercari\.com|paypay\.ne\.jp|google\.com|bing\.com|wikipedia\.org|ebay\.com|etsy\.com|shopify\.com|base\.shop|thebase\.in|thebase\.com)\//gi, "$1\u200b/")
    // 判定71: 列挙漏れのアプリ起動・決済・遠隔操作スキームも汎用的に止める
    // （fb://・weixin://・metamask://・solana:等。時刻12:30は数字始まりのため対象外）。
    .replace(/\b([a-z][a-z0-9+.-]{1,31}):(?=[^\s\u200b])/gi, "$1:\u200b")
    // 判定71: 裸ドメイン＋パス（evil.example.com/path等）の自動リンクも止める。
    // 量指定子は上限付き（無上限だと長文で二乗時間になる）。
    .replace(/\b([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){0,8}\.[a-z]{2,24})(\/)/gi, "$1\u200b$2")
    // 判定71: @groupメンションとメールアドレスの自動リンクも止める。
    .replace(/@(group)\b/gi, "@\u200b$1")
    .replace(/([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24})/g, "$1\u200b@$2")
    // 判定72: パスなし裸ドメイン（evil.example.com）も既知TLD条件で無効化する。
    // item.png等のファイル名（未知TLD）は壊さない。メール・www・スキーム・パス付きは
    // 直前までで無効化済みのため、@や/の直後・ゼロ幅の直前には二重に挿入しない。
    // 判定73: IPアドレス＋パス/ポート・localhost＋パス・アンダースコア入り裸ドメインも自動リンクを止める
    // （版番号1.2.3.4等の単独数字列は対象外。パスかポートを伴う形だけ無効化する）
    .replace(/(?<![A-Za-z0-9.\u200b])((?:\d{1,3}\.){3}\d{1,3})(?=[:\/])/g, "$1\u200b")
    .replace(/\blocalhost(?=\/)/gi, "localhost\u200b")
    .replace(/\b([a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63}){0,8}\.[a-z]{2,24})(\/)/gi, (m, d, slash) => d.includes("_") ? `${d}\u200b${slash}` : m)
    // 判定77: 裸ドメイン（パスなし）はTLD許可リスト方式をやめ、ファイル拡張子の
    // 除外方式へ反転する（.zip/.mov/.foo/.bar/.abc/.rsvp/.gmbh/.casino/.bank等の
    // 列挙漏れTLDでも無効化する）。item.png/file.txt/data.json等のファイル名は壊さない。
    // .zip/.movは実在TLDのため除外せず無効化する（表示文字列自体は残る）。
    .replace(/(?<![A-Za-z0-9._%+\-@\/\u200b])([a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63}){0,8})\.([a-z]{2,24})(?![a-z0-9_-]|\u200b)/gi, (m, d: string, tld: string, offset: number, whole: string) => {
      // 判定75: .py/.sh/.mdは実在ccTLDのため拡張子除外から外し、裸ドメイン
      // （evil.py等）として無効化する。実ファイル名の誤爆は、バッククォート内・
      // よくあるファイル名ステム（README.md/main.py/note.md等）でパス/クエリを
      // 伴わない場合に限って避ける（表示文字列自体は残る）。
      const fileExts = new Set(["png","jpg","jpeg","gif","webp","svg","ico","bmp","tif","tiff","txt","json","xml","csv","tsv","pdf","doc","docx","xls","xlsx","ppt","pptx","odt","ods","mp3","wav","ogg","flac","mp4","avi","mkv","webm","exe","dll","dmg","iso","js","mjs","cjs","ts","tsx","jsx","css","scss","html","htm","php","rb","java","cpp","hpp","bash","zsh","log","ini","cfg","conf","yaml","yml","toml","gz","tar","rar","bz2","xz","lock","woff","woff2","ttf","otf","eot","heic","heif","avif","psd","eps","sketch","db","sqlite","bak","tmp","swp"]);
      const t = tld.toLowerCase();
      if (fileExts.has(t)) return m;
      if (t === "py" || t === "sh" || t === "md") {
        const stem = d.split(".").pop()!.toLowerCase();
        const commonStems = new Set(["readme","changelog","license","licence","note","notes","memo","todo","main","index","app","script","run","setup","test","config","data","file","document","draft","report","guide","manual","spec","design","plan","list","sample","example","demo","util","utils","helper","common","core","server","client","build","deploy","install","start","dev","prod","check","update","backup","restore","migrate","seed","init","conftest","manage","wsgi","asgi","celery","tasks","models","views","urls","settings","admin","api","cli","bot","worker","scheduler","webhook","test_main","test_app"]);
        const after = whole[offset + m.length] ?? "";
        const backticked = whole[offset - 1] === "`" && after === "`";
        const commonFile = (commonStems.has(stem) || stem.startsWith("test_") || stem.endsWith("_test")) && after !== "/" && after !== "?" && after !== "#";
        if (backticked || commonFile) return m;
      }
      return `${d}\u200b.${tld}`;
    })
    // 判定75: プロトコル相対URL（//evil.example）・全角メンション様式もリンク/通知化を止める
    .replace(/(^|[\s(>\[])\/\/([a-z0-9-]+\.[a-z]{2,})/gi, "$1/\u200b/$2")
    .replace(/＠(everyone|here|channel|all)\b/gi, "＠\u200b$1")
    .replace(/@(ｅｖｅｒｙｏｎｅ|ｈｅｒｅ|ｃｈａｎｎｅｌ|ａｌｌ)/gi, "@\u200b$1");
}

/** 分割送信の総数・総時間上限（#593）。暴走・長時間占有を防ぐ。 */
export const MAX_WEBHOOK_CHUNKS = 50;
export const MAX_WEBHOOK_TOTAL_MS = 90_000;

/** notify_low_stock の予算概算（#588）。走査件数×0.6ではなく、1行約48字として
 * 実際の分割上限（Discord1900字/Slack3900字）から見込む。実分割数は精算で補正される。 */
export function estimateNotifyLowStockChunks(maxItems: number, env: NodeJS.ProcessEnv = process.env): number {
  let limit = 1900;
  try { if (env.BASE_MCP_WEBHOOK_URL) limit = classifyWebhookUrl(env.BASE_MCP_WEBHOOK_URL) === "slack" ? 3900 : 1900; } catch { /* 不正URLは送信時に失敗する。Discord上限で概算 */ }
  const n = Number.isFinite(maxItems) ? Math.min(Math.max(0, maxItems), 1_000_000) : (maxItems > 0 ? 1_000_000 : 0); // 判定76 NaN/Infinityで予算概算を壊さない
  return Math.max(1, Math.ceil((n * 48 + 64) / limit));
}

/** 長文を上限文字数以内に分割する（改行優先、1行が長い場合は強制分割）。 */
export function splitWebhookText(text: string, limit: number): string[] {
  if (!Number.isFinite(limit) || limit < 1) throw new Error("Webhook分割上限が不正です。"); // #722 limit=0で無限ループしない
  limit = Math.floor(limit);
  if (text.length <= limit) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.5) cut = limit; if (cut>0 && /[\ud800-\udbff]/.test(rest[cut-1])) cut--;
    // 判定74: 書記素クラスタ（ZWJ絵文字・国旗・肌色修飾・結合文字）の途中で切らない
    if (cut > 0 && cut < rest.length) {
      try {
        const seg = new Intl.Segmenter("ja", { granularity: "grapheme" });
        let lastEnd = 0;
        for (const part of seg.segment(rest.slice(0, Math.min(rest.length, cut + 64)))) {
          const end = part.index + part.segment.length;
          if (end <= cut) lastEnd = end; else break;
        }
        if (lastEnd > 0) cut = lastEnd;
      } catch { /* Segmenter不可の環境では従来のサロゲート保護のみ */ }
    }
    // #779 limit=1でサロゲートペア先頭だとcut=0になり進捗しない。1コードポイント分は上限超過を許して必ず進める。
    if (cut <= 0) cut = (rest.codePointAt(0) ?? 0) > 0xffff ? 2 : 1;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest.length > 0) chunks.push(rest);
  // 判定67: 空白だけのチャンクは通知先が空本文として弾き、途中失敗・部分送信になるため落とす。
  // 全文が空白の場合だけ従来どおり1チャンクを返し、空本文判定は送信側に委ねる。
  const nonBlank = chunks.filter((c) => c.trim().length > 0);
  return nonBlank.length > 0 ? nonBlank : [text];
}

/** #662 本文確定後の実チャンク数（予算の再判定用）。URL未設定・不正時は null
 * （送信側のエラーに委ねる）。メンション無効化後の本文で数える。 */
export function countWebhookChunks(text: string, env: NodeJS.ProcessEnv = process.env): number | null {
  const url = env.BASE_MCP_WEBHOOK_URL;
  if (!url) return null;
  let kind: WebhookKind;
  try { kind = classifyWebhookUrl(url); } catch { return null; }
  return splitWebhookText(neutralizeMentions(text), kind === "discord" ? 1900 : 3900).length;
}

function cancelledWebhookError(sentChunks: number, totalChunks: number): Error & { outcomeUnknown?: boolean; partialSent?: number } {
  const err = new Error(
    `キャンセルされたためWebhook送信を中止しました（${sentChunks}件は送信済み、残り${Math.max(0, totalChunks - sentChunks)}件は未送信です。` +
    (sentChunks > 0 ? "再送すると送信済み分が重複します）" : "送信していません）"),
  ) as Error & { outcomeUnknown?: boolean; partialSent?: number };
  err.partialSent = sentChunks;
  if (sentChunks > 0) err.outcomeUnknown = true; // #661 部分送信分は予算返却しない
  return err;
}

interface InflightWebhook { promise: Promise<{ kind: WebhookKind; chunks: number }>; controller: AbortController; refs: number; sentChunks: number }
const sentBySignal = new WeakMap<AbortSignal, { sent: number }>();
const inflightWebhooks = new Map<string, InflightWebhook>(); // #570 同時二重送信の相乗り
export async function sendWebhook(
  text: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 10_000,
  totalTimeoutMs = MAX_WEBHOOK_TOTAL_MS,
  signal?: AbortSignal, // #661 呼び出し側キャンセルの伝播
): Promise<{ kind: WebhookKind; chunks: number }> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isFinite(totalTimeoutMs) || totalTimeoutMs <= 0) throw new Error("Webhook送信タイムアウトが不正です（正の有限値で指定してください）。送信していません。"); // 判定76 NaNで無制限化しない
  if (!text || !text.trim()) throw new Error("Webhook通知本文が空のため送信しません。");
  if (signal?.aborted) throw cancelledWebhookError(0, countWebhookChunks(text) ?? 1); // #661 送信前に中止
  const dedupKey = createHash("sha256").update(`${process.env.BASE_MCP_WEBHOOK_URL ?? ""}\n${text}`,"utf8").digest("hex"); // 判定79-84 巨大本文をキー保持しない（候補1705）
  let entry = inflightWebhooks.get(dedupKey);
  if (!entry) {
    const controller = new AbortController();
    const promise = sendWebhookOnce(text, fetchFn, timeoutMs, totalTimeoutMs, controller.signal);
    entry = { promise, controller, refs: 0, sentChunks: 0 }; sentBySignal.set(controller.signal, { get sent() { return entry!.sentChunks; }, set sent(v: number) { entry!.sentChunks = v; } });
    inflightWebhooks.set(dedupKey, entry);
    const cleanup = () => { if (inflightWebhooks.get(dedupKey) === entry) inflightWebhooks.delete(dedupKey); };
    promise.then(cleanup, cleanup);
  }
  entry.refs++;
  try {
    if (!signal) return await entry.promise; // 実行中の同一通知は二重に送らない
    return await new Promise<{ kind: WebhookKind; chunks: number }>((resolve, reject) => {
      const onAbort = () => {
        // #661 自分が最後の待機者なら実送信も止める。他の待機者がいれば送信は続く。
        if (entry!.refs <= 1) entry!.controller.abort();
        const err = cancelledWebhookError(entry!.sentChunks, countWebhookChunks(text) ?? 1);
        err.outcomeUnknown = true; // #661 送信中だった分は到達不明（予算返却しない）
        err.message += "（送信中だった分が届いたかどうかは不明です。再送前に通知先を確認してください）";
        reject(err);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort(); // #661 登録前にabortしていた場合（再入含む）も止める
      entry!.promise.then(
        (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
        (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
      );
    });
  } finally { entry.refs--; }
}
async function sendWebhookOnce(
  text: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
  totalTimeoutMs = MAX_WEBHOOK_TOTAL_MS,
  signal?: AbortSignal,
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
  if (chunks.length > MAX_WEBHOOK_CHUNKS) { // #593 送信前に止める（部分送信を作らない）
    throw new Error(`Webhook通知が長すぎます（分割${chunks.length}件、上限${MAX_WEBHOOK_CHUNKS}件）。送信していません。対象件数（max_items等）を減らして再実行してください。`);
  }
  const deadline = Date.now() + totalTimeoutMs;
  let sentChunks=0;
  for (const chunk of chunks) {
    if (signal?.aborted) throw cancelledWebhookError(sentChunks, chunks.length); // #661 チャンク間中止
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) { // #593 総時間上限で打ち切り、未送信分を開示する
      const err=new Error(`Webhook送信が総時間上限（${Math.round(totalTimeoutMs/1000)}秒）に達したため打ち切りました（${sentChunks}件は送信済み、残り${chunks.length-sentChunks}件は未送信です。再送すると送信済み分が重複します）`) as Error&{outcomeUnknown?:boolean;partialSent?:number};
      if (sentChunks>0) err.outcomeUnknown=true; err.partialSent=sentChunks; throw err;
    }
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST", redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          kind === "discord"
            ? { content: chunk, allowed_mentions: { parse: [] } }
            : { text: chunk },
        ),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, remainingMs)))]) : AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, remainingMs))), // #593/#661 fetchへ合成
      });
    } catch (e) {
      if (signal?.aborted) { // #661 送信中キャンセル: 当該チャンクの到達は不明として開示
        const err = cancelledWebhookError(sentChunks, chunks.length);
        err.outcomeUnknown = true;
        err.message += "（送信中だった1件が届いたかどうかは不明です。再送前に通知先を確認してください）";
        throw err;
      }
      const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
      const err=new Error((timedOut
        ? `Webhook送信がタイムアウトしました（${Math.round(timeoutMs / 1000)}秒）。通知が届いたかどうか不明なため、再送前に通知先を確認してください。`
        : `Webhook送信の結果不明（送信済みの可能性があります。再送すると重複します）: ${(e as Error).message}`)
        + (sentChunks?`（${sentChunks}件は送信済み。再送すると重複します）`:"")) as Error&{outcomeUnknown?:boolean;partialSent?:number}; // #490 部分送信を記録
      err.outcomeUnknown=true; err.partialSent=sentChunks; throw err; // #411
    }
    try { void res.body?.cancel().catch(() => {}); } catch { /* 破棄 */ } // 判定68 本文を読まない応答も接続を解放する
    if (!res.ok) { const unknown=res.status>=500;
      // #593 429は打ち切りを開示する（残り未送信・Retry-After・全体再送で重複する旨）
      const retryAfter = res.status===429 ? res.headers?.get?.("retry-after") : null;
      const retryNote = retryAfter && /^\d+$/.test(retryAfter.trim()) ? `Retry-After: ${retryAfter.trim()}秒。` : "";
      const rateNote = res.status===429 ? `レート制限（429）のため打ち切りました（残り${chunks.length-sentChunks}件は未送信です）。${retryNote}時間をおいてから、送信済み分と重複しないよう対象を絞って再送してください。` : "";
      const err=new Error(`Webhook送信失敗: HTTP ${res.status}${unknown?"（通知が届いたかどうか不明なため、再送前に通知先を確認してください）":""}${rateNote}${sentChunks?`（${sentChunks}件は送信済み。再送すると重複します）`:""}`) as Error&{outcomeUnknown?:boolean;partialSent?:number}; if(sentChunks>0||unknown)err.outcomeUnknown=true; err.partialSent=sentChunks; throw err; }
    sentChunks++; // #490 コメントに飲まれていた加算を復活（部分送信の記録）
    if (signal) { const rec = sentBySignal.get(signal); if (rec) rec.sent = sentChunks; } // #661 部分送信開示用
  }
  if (signal?.aborted) throw cancelledWebhookError(sentChunks, chunks.length); // #661
  return { kind, chunks: chunks.length };
}
