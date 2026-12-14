/**
* 商品説明補助・価格提案のローカル計算。
* 外部AIや外部APIは呼ばない。入力された事実だけを使い、
* 仕様・実績を捏造しない（不足情報は※要記入として明示する）。
*/

import { charCount, INVISIBLE_RE, medianSorted, hasVisibleText, truncateGraphemes } from "./values.js"; // 判定73 // 判定68/70 書記素で数える（#727と統一）
export interface CopyInput {
name: string;
features?: string[];
target?: string;
tone?: "polite" | "casual" | "creator";
price?: number;
currentDetail?: string | null;
imageCount?: number;
}

export interface CopySuggestion {
title_candidates: string[];
description_draft: string;
bullet_points: string[];
checklist: string[];
issues: string[];
note: string;
}

export function suggestItemCopy(input: CopyInput): CopySuggestion {
const features = (Array.isArray(input.features)?input.features:[]).filter((f):f is string=>typeof f==="string").map((f) => f.trim()).filter((f)=>hasVisibleText(f)); // 判定70 非文字列要素で例外にしない / 判定73 不可視のみの特徴は箇条書きに入れない
const issues: string[] = [];
if (!hasVisibleText(input.currentDetail)) issues.push("現在の説明文が空です。"); // 判定73 不可視のみは空
else if (charCount(input.currentDetail!.replace(INVISIBLE_RE,"").trim()) < 80) issues.push( // 判定70 絵文字を2文字に水増ししない
"現在の説明文が短めです（80字未満）。素材・サイズ・発送目安を足すと購入判断がしやすくなります。");
if (input.imageCount!== undefined && (!Number.isInteger(input.imageCount) || input.imageCount < 0)) issues.push("画像枚数が不正です（0以上の整数で確認してください）。"); // 判定70
else if (input.imageCount === 0) issues.push("画像がありません。最低1枚、できれば使用イメージも追加してください。");
if (input.price!== undefined && (!Number.isFinite(input.price) || input.price < 0)) issues.push("価格が不正です（0以上の数値で確認してください）。"); // 判定70
if (!hasVisibleText(input.name)) issues.push("商品名が空です（不可視文字のみの名前は表示されません）。"); // 判定73
if (features.length === 0) issues.push("特徴（features）が未入力です。素材・サイズ・用途などの事実を渡すと下書きの精度が上がります。");
// 判定66 商品名・特徴・対象の誇大表現も SNS 文案・整形案と同様に注意として出す
for (const [label, text] of [["商品名", input.name], ["対象", input.target ?? ""], ...features.map((f) => ["特徴", f] as const)] as const) {
  const claim = text ? containsUnverifiedClaim(text) : null;
  if (claim) issues.push(`${label}「${text}」には根拠を確認できない表現（${claim}）が含まれています。事実で裏付けられる場合のみ使ってください。`);
}

const titleCandidates = [
input.name,
features.length? `${input.name}｜${features[0]}`: `${input.name}｜※特徴を一言で`,
hasVisibleText(input.target)? `${input.target}向け ${input.name}`: `${input.name} ※対象・用途を追記`, // 判定73
];

const opening =
input.tone === "casual"
? `${input.name}です。`
: input.tone === "creator"
? `${input.name}を頒布します。`
: `${input.name}の商品ページです。`;
const lines = [
opening,
"",
features.length ? "■ 特徴" : "■ 特徴\n※要記入：素材・サイズ・仕様など、事実だけを箇条書きで",
...features.map((f) => `・${f}`),
"",
"■ 仕様",
"※要記入：サイズ／素材／内容物／注意事項",
"",
"■ 発送について",
"※要記入：発送目安日数・配送方法",
];
if (input.price!== undefined && Number.isFinite(input.price) && input.price >= 0) lines.push("", `価格：${input.price.toLocaleString("ja-JP")}円（税込かどうか要確認）`); // 判定70 NaN・負価格を文案に入れない

return {
title_candidates: titleCandidates,
description_draft: lines.join("\n"),
bullet_points: features,
checklist: [
"タイトルに商品名＋特徴・用途のキーワードが入っているか",
"素材・サイズ・内容物など事実情報が揃っているか（推測で書かない）",
"画像が1枚以上あるか、使用イメージがあるか",
"発送目安と注意事項が書かれているか",
"価格の税込表記が正しいか",
],
issues,
note: "下書きは入力された事実だけから組み立てています。※要記入の部分は実物に合わせて埋めてください。公開前に内容を必ず確認してください。",
};
}

export interface PriceInput {
cost: number;
shippingCost?: number;
/** 手数料率（%）。BASEの現行手数料は利用者自身で確認すること。既定0。 */
feeRatePercent?: number;
targetMarginPercent?: number;
competitorPrices?: number[];
desiredPrice?: number;
}

export interface PriceSuggestion {
break_even_price: number;
target_price_raw: number;
candidates: Array<{ price: number; margin_yen: number; margin_percent: number}>;
competitor_stats: { count: number; min: number; median: number; max: number} | null;
desired_price_evaluation: { price: number; margin_yen: number; margin_percent: number} | null;
note: string;
}

function marginAt(price: number, cost: number, shipping: number, feeRate: number) {
const marginYen = Math.round(price - price * feeRate - cost - shipping);
return { price, margin_yen: marginYen, margin_percent: price > 0? Math.round((marginYen / price) * 1000) / 10: 0};
}

/** 価格を「きりのよい候補」へ切り上げる（100円単位・80円終わり・980円終わり）。 */
function niceCandidates(raw: number): number[] {
const set = new Set<number>();
set.add(Math.ceil(raw / 100) * 100);
const base1000 = Math.floor(raw / 1000) * 1000;
for (const tail of [480, 800, 980]) {
const p = base1000 + tail;
set.add(p >= raw? p: p + 1000);
}
set.add(Math.ceil(raw / 500) * 500);
return [...set].filter((p) => p > 0).sort((a, b) => a - b).slice(0, 5);
}

export function suggestPrice(input: PriceInput): PriceSuggestion {
// 判定70 NaN・負の原価/送料/率で負価格・null化した候補を返さない
for (const [label, v] of [["原価", input.cost], ["送料", input.shippingCost ?? 0], ["手数料率", input.feeRatePercent ?? 0], ["目標利益率", input.targetMarginPercent ?? 30]] as const) {
  if (!Number.isFinite(v) || v < 0) throw new Error(`${label}は0以上の数値で指定してください。`);
}
if (input.desiredPrice !== undefined && (!Number.isFinite(input.desiredPrice) || input.desiredPrice < 0))
  throw new Error("希望価格は0以上の数値で指定してください。");
const shipping = input.shippingCost?? 0;
const feeRate = (input.feeRatePercent?? 0) / 100;
const targetMargin = (input.targetMarginPercent?? 30) / 100;
const denom = 1 - feeRate - targetMargin;
if (denom <= 0) {
throw new Error("手数料率と目標利益率の合計が100%以上です。どちらかを下げてください。");
}
const breakEven = Math.ceil((input.cost + shipping) / (1 - feeRate));
const raw = Math.ceil((input.cost + shipping) / denom);
// 判定71 巨大な原価・送料で候補価格・利益がInfinity/NaN（JSON null）になる場合は明示エラーにする
if (!Number.isFinite(breakEven) || !Number.isFinite(raw))
  throw new Error("原価・送料が大きすぎて価格候補を計算できません。金額を確認してください。");

const competitors = [...(input.competitorPrices?? [])].filter((p) => Number.isFinite(p) && p > 0).sort((a, b) => a - b); // 判定70 Infinity競合価格で中央値をnull化しない
const competitorStats = competitors.length
? {
count: competitors.length,
min: competitors[0],
median: medianSorted(competitors), // #303 判定70
max: competitors[competitors.length - 1],
}
: null;

return {
break_even_price: breakEven,
target_price_raw: raw,
candidates: niceCandidates(raw).filter((p) => Number.isFinite(p)).map((p) => marginAt(p, input.cost, shipping, feeRate)), // 判定71
competitor_stats: competitorStats,
desired_price_evaluation:
input.desiredPrice!== undefined? marginAt(input.desiredPrice, input.cost, shipping, feeRate): null,
note: "手数料率は入力値で計算しています。BASEの現行手数料・決済手数料は公式情報で確認し、fee_rate_percentに反映してください。競合価格は参考値で、値付けの最終判断はショップ側で行ってください。",
};
}

export type SnsAnnouncementType = "new" | "restock" | "event" | "sale" | "info";

export interface SnsPostInput {
name: string;
announcementType?: SnsAnnouncementType;
features?: string[];
price?: number;
/** 割引前の価格。salePrice（または price）と両方そろい、実際に安い場合だけ割引率を計算する。 */
originalPrice?: number;
salePrice?: number;
taxIncluded?: boolean;
/** 在庫数（入力時点の事実）。指定時のみ「在庫○点」と書く。希少性の煽りはしない。 */
stock?: number;
/** 期間・日時などの事実テキスト（例: 12月20日〜12月25日）。入力された場合のみ使う。 */
periodText?: string;
eventName?: string;
url?: string;
category?: string;
keywords?: string[];
tone?: "polite" | "casual" | "creator";
/** 既存商品が非公開の場合に true。告知前の公開状態確認を注意書きに入れる。 */
itemHidden?: boolean;
}

export interface SnsPostDraft {
headline_candidates: string[];
body_drafts: Array<{ label: string; text: string; character_count: number}>;
hashtag_candidates: string[];
/** 文案に実際に使った入力事実。 */
facts_used: string[];
/** 入力がなく文案に入れなかった項目（推測で埋めていない）。 */
missing_facts: string[];
cautions: string[];
note: string;
}

/**
* 根拠を確認できない誇大表現。入力に含まれていても文案には採用せず、
* 注意書きで知らせる（虚偽・誇大な告知を作らないため）。
*/
const UNVERIFIED_CLAIMS = [
"絶対", "必ず", "No.1", "No1", "ナンバーワン", "史上", "最強", "最高", "最安",
"激安", "破格", "大特価", "完売必至", "売り切れ必至", "今だけ", "限定価格",
"業界初", "日本一", "世界一", "大人気", "爆売れ",
];

function containsUnverifiedClaim(text: string): string | null {
// 判定66 全角・大小ゆれ（Ｎｏ．１ / no.1）・ゼロ幅文字・空白挟みで誇大表現判定を迂回させない
const normalizeClaimText = (t: string) => t.normalize("NFKC").toLowerCase().replace(INVISIBLE_RE, "")
  .replace(/[\s　・\-‐‑‒–—_./／|｜:：;；,、。!！?？「」『』()（）[\]【】~〜…]+/g, ""); // 判定70 区切り挟み（最・高 / No-1）で迂回させない
const normalized = normalizeClaimText(text);
return UNVERIFIED_CLAIMS.find((w) => normalized.includes(normalizeClaimText(w)))?? null;
}

function toHashtag(raw: string): string | null {
const cleaned = raw.normalize("NFKC").replace(/[^\p{L}\p{N}_]/gu, "").trim(); // 判定70/71 #・+・&・=・@・引用符等で壊れたハッシュタグを作らない
if (charCount(cleaned) < 2 || /^\p{N}+$/u.test(cleaned)) return null; // 判定73 数字だけのタグは多くの投稿先で無効
return `#${truncateGraphemes(cleaned, 30)}`; // 判定68/73 30字超は丸ごと捨てず切り詰める
}

/**
* SNS告知文案の材料をローカル生成する。投稿自体はしない。
* 入力された事実だけを使い、割引率は価格の組から計算できる場合のみ書き、
* 誇大表現は入力にあっても採用しない。不足情報は missing_facts で明示する。
*/
export function draftSnsPost(input: SnsPostInput): SnsPostDraft {
const type = input.announcementType?? "info";
const cautions: string[] = [];
// 判定73 不可視のみの期間・イベント名・URLは未入力として扱う（空行・空事実を出さない）
input = { ...input,
  periodText: hasVisibleText(input.periodText) ? input.periodText : undefined,
  eventName: hasVisibleText(input.eventName) ? input.eventName : undefined,
  url: hasVisibleText(input.url) ? input.url : undefined,
  category: hasVisibleText(input.category) ? input.category : undefined };
if (!hasVisibleText(input.name)) cautions.push("商品名が空です（不可視文字のみの名前は表示されません）。");
const factsUsed: string[] = [`商品名: ${input.name}`];
const missingFacts: string[] = [];

const rawFeatures = (Array.isArray(input.features)?input.features:[]).filter((f):f is string=>typeof f==="string").map((f) => f.trim()).filter((f)=>hasVisibleText(f)); // 判定70/73
const features: string[] = [];
for (const f of rawFeatures) {
const claim = containsUnverifiedClaim(f);
if (claim) {
cautions.push(`特徴「${f}」には根拠を確認できない表現（${claim}）が含まれるため、文案には採用しませんでした。事実で裏付けられる場合のみ、投稿前にご自身で判断して加えてください。`);
} else {
features.push(f);
}
}
if (features.length > 0) factsUsed.push(`特徴: ${features.join(" / ")}`);
else missingFacts.push("特徴（素材・サイズ・仕様などの事実）");

// 判定70 NaN・負価格・負/小数在庫を事実として文案に入れない
const validMoney = (v?: number) => v !== undefined && Number.isFinite(v) && v >= 0 ? v : undefined;
if ((input.price !== undefined && validMoney(input.price) === undefined) || (input.salePrice !== undefined && validMoney(input.salePrice) === undefined)
  || (input.originalPrice !== undefined && validMoney(input.originalPrice) === undefined))
  cautions.push("価格の入力が不正なため、価格表現は文案に入れていません（0以上の数値で確認してください）。");
input = { ...input, price: validMoney(input.price), salePrice: validMoney(input.salePrice), originalPrice: validMoney(input.originalPrice) };
if (input.stock !== undefined && (!Number.isInteger(input.stock) || input.stock < 0)) {
  cautions.push("在庫数の入力が不正なため、在庫表現は文案に入れていません（0以上の整数で確認してください）。");
  input = { ...input, stock: undefined };
}
const currentPrice = input.salePrice?? input.price;
let discountPercent: number | null = null;
if (input.originalPrice!== undefined && currentPrice!== undefined) {
if (currentPrice < input.originalPrice) {
const rawPercent=(1 - currentPrice / input.originalPrice) * 100;
 // #854 割引率を切り上げて誇大表示しない（99.9%を100%OFFと書かない）。1%以上は小数第1位、1%未満は小数第2位で切り捨てる
 // 判定78 割引後価格が0でない限り100%OFFにしない（originalPrice:1e308,
 // salePrice:1 では比率がアンダーフローして rawPercent=100 になるため
 // 99.9%を上限とする）。
 discountPercent = currentPrice === 0 ? 100 : Math.min(99.9, rawPercent >= 1 ? Math.floor((rawPercent + 1e-9) * 10) / 10 : Math.floor((rawPercent + 1e-9) * 100) / 100);
if (discountPercent === 0) { discountPercent = null; cautions.push("割引率が0.01%未満のため、%OFF表示は文案に入れていません（0%OFFと書きません）。"); factsUsed.push(`価格: ${input.originalPrice.toLocaleString("ja-JP")}円 → ${currentPrice.toLocaleString("ja-JP")}円`); }
else factsUsed.push(`価格: ${input.originalPrice.toLocaleString("ja-JP")}円 → ${currentPrice.toLocaleString("ja-JP")}円（${discountPercent}%OFFは入力価格から計算）`);
} else {
cautions.push("割引前価格以下になっていないため、割引表現は文案に入れませんでした。価格の入力を確認してください。");
factsUsed.push(`価格: ${currentPrice.toLocaleString("ja-JP")}円`);
}
} else if (currentPrice!== undefined) {
factsUsed.push(`価格: ${currentPrice.toLocaleString("ja-JP")}円`);
if (type === "sale") {
missingFacts.push("割引前価格（割引率を書くには割引前・割引後の両価格が必要です）");
cautions.push("セール告知ですが割引前価格が未入力のため、割引率・割引額は書いていません。");
}
} else {
missingFacts.push("価格");
}
if (currentPrice!== undefined && input.taxIncluded === undefined) {
cautions.push("価格が税込かどうか未入力です。投稿前に税込表記を確認してください。");
}
if (input.stock!== undefined) factsUsed.push(`在庫: ${input.stock}点（入力時点）`);
if (input.periodText) factsUsed.push(`期間・日時: ${input.periodText}`);
else if (type === "sale" || type === "event") missingFacts.push("期間・日時");
if (input.eventName) factsUsed.push(`イベント名: ${input.eventName}`);
if (input.url) factsUsed.push(`URL: ${input.url}`);
else missingFacts.push("商品ページURL");
if (input.itemHidden) {
cautions.push("この商品は現在非公開です。告知する前に公開状態と販売可否を確認してください。");
}
if (input.stock === 0) {
cautions.push("在庫が0点です。販売告知として投稿する前に在庫を確認してください。");
}

// 判定65 商品名・イベント名・期間テキスト内の誇大表現も注意書きで知らせる
// （商品名は文案から外せないため、採用可否は投稿者の判断として明示する）
for (const [label, text] of [["商品名", input.name], ["イベント名", input.eventName], ["期間・日時", input.periodText]] as const) {
if (!text) continue;
const claim = containsUnverifiedClaim(text);
if (claim) cautions.push(`${label}「${text}」には根拠を確認できない表現（${claim}）が含まれています。事実で裏付けられる場合のみ投稿してください。`);
}

const typeLabel: Record<SnsAnnouncementType, string> = {
new: "新商品のお知らせ",
restock: "再入荷のお知らせ",
event: "イベントのお知らせ",
sale: "セールのお知らせ",
info: "お知らせ",
};
const headlineCandidates = [
`${input.name}`,
features.length > 0? `${input.name}｜${features[0]}`: `${input.name}のご案内`,
input.eventName? `${input.eventName}：${input.name}`: `${input.name}をチェック`,
];

const priceLine =
currentPrice === undefined
? null
: discountPercent!== null
? `価格：${(input.originalPrice as number).toLocaleString("ja-JP")}円 → ${currentPrice.toLocaleString("ja-JP")}円（${discountPercent}%OFF${input.taxIncluded? "・税込": ""}）`
: `価格：${currentPrice.toLocaleString("ja-JP")}円${input.taxIncluded? "（税込）": ""}`;
const stockLine = input.stock!== undefined && input.stock > 0? `在庫：${input.stock}点（入力時点）`: null;
const periodLine = input.periodText? `期間・日時：${input.periodText}`: null;
const eventLine = input.eventName? `イベント：${input.eventName}`: null;

const opening =
input.tone === "casual"
? `${input.name}のお知らせです。`
: input.tone === "creator"
? `${input.name}を頒布します。`
: `${input.name}のご案内です。`;
const standardLines = [
headlineCandidates[0],
"",
opening,
...features.map((f) => `・${f}`),
...(eventLine? [eventLine]: []),
...(periodLine? [periodLine]: []),
...(priceLine? [priceLine]: []),
...(stockLine? [stockLine]: []),
...(input.url? ["", input.url]: []),
];
const shortParts = [
headlineCandidates[0],
features.length > 0? features.slice(0, 2).join("、"): null,
priceLine,
periodLine,
input.url?? null,
].filter((p): p is string => Boolean(p));

const hashtagSet = new Set<string>();
for (const raw of [...(Array.isArray(input.keywords)?input.keywords.filter((k):k is string=>typeof k==="string"):[]), input.category?? "", input.name]) { // 判定70
const tag = toHashtag(raw);
if (tag &&!containsUnverifiedClaim(tag)) hashtagSet.add(tag);
if (hashtagSet.size >= 10) break;
}
const hashtags = [...hashtagSet];
if (hashtags.length === 0) missingFacts.push("ハッシュタグ候補の材料（keywords / category）");

const standardText = standardLines.join("\n") + (hashtags.length? `\n\n${hashtags.join(" ")}`: "");
const shortText = shortParts.join(" ") + (hashtags.length? ` ${hashtags.slice(0, 3).join(" ")}`: "");

return {
headline_candidates: headlineCandidates,
body_drafts: [
{ label: "標準（投稿先を問わない長さ）", text: standardText, character_count: charCount(standardText)},
{ label: "短文（文字数制限のある投稿先向け）", text: shortText, character_count: charCount(shortText)},
],
hashtag_candidates: hashtags,
facts_used: factsUsed,
missing_facts: missingFacts,
cautions,
note:
"文案の材料だけを返します。投稿自体はしません。" +
"入力された事実だけを使い、割引率は入力価格から計算できる場合のみ書いています。" +
"投稿前に価格・在庫・期間・URL・公開状態が最新か必ず確認してください。",
};
}
