/**
* 商品説明補助・価格提案のローカル計算。
* 外部AIや外部APIは呼ばない。入力された事実だけを使い、
* 仕様・実績を捏造しない（不足情報は※要記入として明示する）。
*/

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
const features = (input.features?? []).map((f) => f.trim()).filter(Boolean);
const issues: string[] = [];
if (!input.currentDetail || input.currentDetail.trim() === "") issues.push("現在の説明文が空です。");
else if (input.currentDetail.trim().length < 80) issues.push("現在の説明文が短めです（80字未満）。素材・サイズ・発送目安を足すと購入判断がしやすくなります。");
if (input.imageCount!== undefined && input.imageCount === 0) issues.push("画像がありません。最低1枚、できれば使用イメージも追加してください。");
if (features.length === 0) issues.push("特徴（features）が未入力です。素材・サイズ・用途などの事実を渡すと下書きの精度が上がります。");

const titleCandidates = [
input.name,
features.length? `${input.name}｜${features[0]}`: `${input.name}｜※特徴を一言で`,
input.target? `${input.target}向け ${input.name}`: `${input.name} ※対象・用途を追記`,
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
if (input.price!== undefined) lines.push("", `価格：${input.price.toLocaleString("ja-JP")}円（税込かどうか要確認）`);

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
const shipping = input.shippingCost?? 0;
const feeRate = (input.feeRatePercent?? 0) / 100;
const targetMargin = (input.targetMarginPercent?? 30) / 100;
const denom = 1 - feeRate - targetMargin;
if (denom <= 0) {
throw new Error("手数料率と目標利益率の合計が100%以上です。どちらかを下げてください。");
}
const breakEven = Math.ceil((input.cost + shipping) / (1 - feeRate));
const raw = Math.ceil((input.cost + shipping) / denom);

const competitors = [...(input.competitorPrices?? [])].filter((p) => p > 0).sort((a, b) => a - b);
const competitorStats = competitors.length
? {
count: competitors.length,
min: competitors[0],
median: competitors[Math.floor(competitors.length / 2)],
max: competitors[competitors.length - 1],
}
: null;

return {
break_even_price: breakEven,
target_price_raw: raw,
candidates: niceCandidates(raw).map((p) => marginAt(p, input.cost, shipping, feeRate)),
competitor_stats: competitorStats,
desired_price_evaluation:
input.desiredPrice!== undefined? marginAt(input.desiredPrice, input.cost, shipping, feeRate): null,
note: "手数料率は入力値で計算しています。BASEの現行手数料・決済手数料は公式情報で確認し、fee_rate_percentに反映してください。競合価格は参考値で、値付けの最終判断はショップ側で行ってください。",
};
}
