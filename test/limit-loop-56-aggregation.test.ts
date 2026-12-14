import { describe, it, expect } from "vitest";
import { summarizeSales, analyzeCampaign, analyzeCustomers, analyzeSeasonality, analyzeBestSellers, analyzeCategories, analyzeShop } from "../src/analysis.js";
import { inventoryValuation, fulfillmentAging } from "../src/insights2.js";
import { variationImbalance, stockConcentration, descriptionLengthDistribution } from "../src/insights3.js";
import { orderStatusBreakdown, cancellationAnalysis, titleLengthDistribution } from "../src/insights4.js";
import { shippingBySubtotalBand, inventoryByVisibility, titleKeywordFrequency } from "../src/insights5.js";
import { quantityOf, charCount } from "../src/values.js";
import { pickingList } from "../src/practical.js";
import { reorderSuggestions, slowMovingItems, bulkPriceAdjustPreview, duplicateVariationNames } from "../src/practical2.js";
import { variationStockGaps } from "../src/practical3.js";
import { dispatchChecklist, variationPriceSpread } from "../src/practical4.js";
import { packingSlipsMasked, salesGoalGap, priceChangeSimulator } from "../src/practical5.js";
import { shippingCapacityPlan } from "../src/practical6.js";
import { campaignRoiPlan, workQueuePlan } from "../src/practical7.js";
import { demandForecastPlan, customerLtvPlan, seasonalItemPlan, revenueConcentrationPlan, fulfillmentSlaPlan } from "../src/practical8.js";

/** 限界ループ判定56 集計方向監査 候補717〜740 */
describe("717 __proto__等の外部キーで集計が消えない・汚染しない", () => {
  it("by_status/by_payment_method", () => {
    const r: any = summarizeSales([{ unique_key: "a", status: "__proto__", ordered_at: "2026-12-01", payment: { method: "__proto__" }, amounts: { total: 100 } }] as any);
    expect(r.by_status["__proto__"]).toBe(1);
    expect(r.by_payment_method["__proto__"]).toBe(1);
    expect(JSON.stringify(r.by_status)).toContain("__proto__");
  });
  it("campaign referrer/via は Object.prototype を汚染しない", () => {
    const r: any = analyzeCampaign([{ status: "ordered", amounts: { total: 100 }, referrer: { site_domain: "__proto__" }, via: "__proto__" }] as any);
    expect(r.by_referrer_domain["__proto__"].orders).toBe(1);
    expect(r.by_via["__proto__"].orders).toBe(1);
    expect((Object.prototype as any).orders).toBeUndefined();
  });
  it("orderStatusBreakdown", () => {
    const r = orderStatusBreakdown([{ status: "__proto__" }, { status: "__proto__" }] as any);
    expect(r.by_status).toEqual([{ status: "__proto__", count: 2, share: 1 }]);
  });
});

describe("718 顧客の最終購入は同日内でも実時刻で判定", () => {
  it("同日01時の後に同日23時が来たら上書きする", () => {
    const r = analyzeCustomers([
      { unique_key: "a", status: "ordered", ordered_at: "2026-12-01T01:00:00+09:00", customer_id_hash: "h", amounts: { total: 1 } },
      { unique_key: "b", status: "ordered", ordered_at: "2026-12-01T23:00:00+09:00", customer_id_hash: "h", amounts: { total: 1 } },
    ] as any, (s: string) => s);
    expect(r.top_repeat[0].last_ordered_at).toBe("2026-12-01T23:00:00+09:00");
  });
});

describe("719 dispatched:'false'・日時でない dispatched_at を発送済みにしない", () => {
  it("summarizeSales", () => {
    const r = summarizeSales([{ unique_key: "a", status: "ordered", ordered_at: "2026-12-01", dispatched: "false", amounts: { total: 1 } }] as any);
    expect(r.undispatched_count).toBe(1);
  });
  it("pickingList / shippingCapacityPlan / workQueuePlan", () => {
    const o = [{ unique_key: "a", status: "ordered", ordered_at: "2026-12-01", dispatched_at: "false", items: [{ item_id: 1, quantity: 1 }] }];
    expect(pickingList(o as any).order_count).toBe(1);
    expect(shippingCapacityPlan(o as any, 1, "2026-12-14").pending_orders).toBe(1);
    expect(workQueuePlan([], o as any).queue[0].count).toBe(1);
  });
});

describe("720 不正な先行候補から後続の有効値へ倒す", () => {
  it("shippingBySubtotalBand の送料", () => {
    const r: any = shippingBySubtotalBand([{ status: "ordered", amounts: { subtotal: 500, shipping_fee: "abc" }, shipping_fee: 300 }] as any);
    expect(r.orders).toBe(1);
    expect(r.bands[0].mean_shipping_fee_yen).toBe(300);
  });
  it("bestSellers の数量 amount→quantity", () => {
    const r: any = analyzeBestSellers([{ unique_key: "a", status: "ordered", ordered_at: "2026-12-01", lines: [{ item_id: 1, amount: "abc", quantity: 2, price: 100 }] }] as any);
    expect(r.ranking[0].quantity).toBe(2);
    expect(r.ranking[0].sales).toBe(200);
  });
  it("SLA の発送日時フォールバック", () => {
    const r = fulfillmentSlaPlan([{ status: "dispatched", ordered_at: "2026-12-01", dispatched_at: "garbage", delivery: { dispatched_at: "2026-12-03" } }] as any);
    expect(r.measured_orders).toBe(1);
    expect(r.median_days).toBe(2);
  });
  it("campaign の直下割引フォールバック", () => {
    const r: any = analyzeCampaign([{ status: "ordered", amounts: { total: 1000, coupon_discount: { amount: "abc" } }, coupon_discount: { amount: 200 } }] as any);
    expect(r.coupon.discount_amount).toBe(200);
  });
});

describe("721 小数数量は不明として分離", () => {
  it("quantityOf", () => {
    expect(quantityOf({ quantity: 1.5 })).toBeNull();
    expect(quantityOf({ quantity: 1.5, count: 2 })).toBe(2);
    expect(quantityOf({ quantity: 0 })).toBe(0);
    expect(quantityOf({ quantity: -1 })).toBe(-1);
  });
  it("reorderSuggestions は 0.5個を1個に丸めない", () => {
    const r: any = reorderSuggestions([{ id: 1, name: "a", stock: 0, visible: true }], [{ status: "ordered", items: [{ item_id: 1, quantity: 0.5 }] }]);
    expect(r.count).toBe(0);
    expect(r.quantity_unknown_lines).toBe(1);
  });
});

describe("722 小数在庫は評価額・集中度の合計へ混ぜない", () => {
  const items = [{ id: 1, name: "a", price: 1000, stock: 1.5, visible: true }, { id: 2, name: "b", price: 1000, stock: 2, visible: true }] as any;
  it("inventoryValuation", () => {
    const r: any = inventoryValuation(items);
    expect(r.total_units).toBe(2);
    expect(r.total_value_yen).toBe(2000);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("stockConcentration / inventoryByVisibility", () => {
    const c: any = stockConcentration(items);
    expect(c.total_value_yen).toBe(2000);
    expect(c.decimal_stock_items).toBe(1);
    const v: any = inventoryByVisibility(items);
    expect(v.visible.units).toBe(2);
    expect(v.decimal_stock_items).toBe(1);
  });
});

describe("723 明示期間の季節性集計に期間外注文を混ぜない", () => {
  it("by_month/by_weekday と開示", () => {
    const r: any = analyzeSeasonality([
      { status: "ordered", ordered_at: "2025-01-06T00:00:00+09:00", amounts: { total: 99999 } },
      { status: "ordered", ordered_at: "2026-12-07T00:00:00+09:00", amounts: { total: 100 } },
    ] as any, { from: "2026-12-07", to: "2026-12-13" });
    expect(r.by_month["2025-01"]).toBeUndefined();
    expect(r.by_weekday["月"].sales).toBe(100);
    expect(r.by_weekday["月"].avg_sales_per_occurrence).toBe(100);
    expect(r.out_of_period_orders).toBe(1);
  });
});

describe("724 負合計・負割引を分離開示", () => {
  it("cancellationAnalysis", () => {
    const r: any = cancellationAnalysis([{ status: "cancelled", amounts: { total: -500 } }, { status: "ordered", amounts: { total: -100 } }] as any);
    expect(r.cancelled_negative_total_orders).toBe(1);
    expect(r.cancelled_negative_amount_yen).toBe(-500);
    expect(r.non_cancelled_negative_total_orders).toBe(1);
  });
  it("analyzeCampaign", () => {
    const r: any = analyzeCampaign([{ status: "ordered", amounts: { total: -100, coupon_discount: { amount: -50 } } }] as any);
    expect(r.negative_total_orders).toBe(1);
    expect(r.negative_total_sales).toBe(-100);
    expect(r.negative_discount_orders).toBe(1);
    expect(r.coupon.orders).toBe(0);
  });
});

describe("725 status=dispatched を未発送系ツールに入れない", () => {
  const o = [{ unique_key: "a", status: "dispatched", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: 1 }] }];
  it("dispatchChecklist / packingSlipsMasked / shippingCapacityPlan / workQueuePlan", () => {
    expect(dispatchChecklist(o as any).count).toBe(0);
    expect(packingSlipsMasked(o as any).count).toBe(0);
    expect(shippingCapacityPlan(o as any, 1, "2026-12-14").pending_orders).toBe(0);
    expect(workQueuePlan([], o as any).queue.length).toBe(0);
  });
});

describe("726 古い順はTZオフセット込みの実時刻順", () => {
  it("dispatchChecklist", () => {
    // 文字列順では 2026-12-01T20:00+09:00 (=11:00Z) が先だが実時刻は 15:00Z の方が後
    const r = dispatchChecklist([
      { unique_key: "late", status: "ordered", ordered_at: "2026-12-01T15:00:00Z", items: [] },
      { unique_key: "early", status: "ordered", ordered_at: "2026-12-01T20:00:00+09:00", items: [] },
      { unique_key: "invalid", status: "ordered", ordered_at: "garbage", items: [] },
    ] as any);
    expect(r.orders.map((x: any) => x.order_key)).toEqual(["early", "late", "invalid"]);
  });
});

describe("727 文字数は書記素で数える", () => {
  it("charCount / title / description", () => {
    expect(charCount("🎒🎒")).toBe(2);
    expect(titleLengthDistribution([{ id: 1, name: "🎒🎒" }] as any).median_chars).toBe(2);
    expect(descriptionLengthDistribution([{ id: 1, name: "a", detail: "🎒".repeat(10) }] as any).median_chars).toBe(10);
  });
});

describe("728 キーワード・種類名の全角/句読点ゆれを寄せる", () => {
  it("titleKeywordFrequency", () => {
    const r: any = titleKeywordFrequency([{ id: 1, name: "ＡＢＣ　新刊。" }, { id: 2, name: "abc 新刊" }] as any);
    const abc = r.top_keywords.find((k: any) => k.keyword === "abc");
    const shinkan = r.top_keywords.find((k: any) => k.keyword === "新刊");
    expect(abc.items_with_keyword).toBe(2);
    expect(shinkan.items_with_keyword).toBe(2);
  });
  it("duplicateVariationNames", () => {
    const r: any = duplicateVariationNames([{ id: 1, name: "a", variations: [{ name: "Ａ　赤" }, { name: "A 赤" }] }]);
    expect(r.count).toBe(1);
  });
});

describe("729 variationImbalance の total_stock は純合計", () => {
  it("負在庫込み・分母開示", () => {
    const r: any = variationImbalance([{ id: 1, name: "a", variations: [{ stock: 10 }, { stock: -5 }] }] as any);
    expect(r.items[0].total_stock).toBe(5);
    expect(r.items[0].positive_stock_total).toBe(10);
    expect(r.items[0].negative_stock_units).toBe(-5);
    expect(r.items[0].max_share).toBe(1);
  });
});

describe("730 shippingCapacityPlan の検証と点数捏造防止", () => {
  it("NaN容量・不正開始日は日本語エラー", () => {
    expect(() => shippingCapacityPlan([], NaN, "2026-12-14")).toThrow(/capacity_per_day/);
    expect(() => shippingCapacityPlan([], 1, "2026-02-30")).toThrow(/開始日/);
  });
  it("点数不明を1点と数えない", () => {
    const r: any = shippingCapacityPlan([{ status: "ordered", items: [] }], 1, "2026-12-14");
    expect(r.pending_units).toBe(0);
    expect(r.units_unknown_orders).toBe(1);
    expect(r.pending_units_is_lower_bound).toBe(true);
  });
  it("小数 item_count は点数にしない", () => {
    const r: any = shippingCapacityPlan([{ status: "ordered", item_count: 1.5, items: [{ quantity: 2 }] }], 1, "2026-12-14");
    expect(r.pending_units).toBe(2);
  });
});

describe("731 demandForecastPlan の検証と未来注文開示", () => {
  it("NaN days は日本語エラー", () => {
    expect(() => demandForecastPlan([], [], NaN, 30)).toThrow(/days/);
    expect(() => demandForecastPlan([], [], 90, 0)).toThrow(/horizon_days/);
  });
  it("未来注文を開示する", () => {
    const r: any = demandForecastPlan([{ id: 1, name: "a", stock: 1 }], [{ status: "ordered", ordered_at: "2999-01-01", items: [{ item_id: 1, quantity: 1 }] }], 90, 30);
    expect(r.future_orders).toBe(1);
  });
});

describe("732 ステータス等の大小・空白ゆれを同一分類へ", () => {
  it("orderStatusBreakdown / summarizeSales 未発送", () => {
    const r = orderStatusBreakdown([{ status: " Ordered " }, { status: "ordered" }, { status: 123 }] as any);
    expect(r.by_status.find((s: any) => s.status === "ordered")?.count).toBe(2);
    expect(r.by_status.find((s: any) => s.status === "unknown")?.count).toBe(1);
    const s = summarizeSales([{ unique_key: "a", status: " Ordered ", ordered_at: "2026-12-01", amounts: { total: 1 } }] as any);
    expect(s.undispatched_count).toBe(1);
    expect(s.by_status).toEqual({ ordered: 1 });
  });
});

describe("733 analyzeCategories の分析対象はキャンセル除外", () => {
  it("analyzed_order_details", () => {
    const r: any = analyzeCategories([{ id: 1, name: "a", price: 100, stock: 1, visible: true, categories: [{ id: 1, name: "c" }] }] as any, [
      { unique_key: "a", status: "ordered", ordered_at: "2026-12-01", lines: [{ item_id: 1, amount: 1, price: 100 }] },
      { unique_key: "b", status: "cancelled", ordered_at: "2026-12-01", lines: [{ item_id: 1, amount: 1, price: 100 }] },
    ] as any);
    expect(r.analyzed_order_details).toBe(1);
    expect(r.cancelled_order_details).toBe(1);
  });
});

describe("734 analyzeShop price_stats は0円で薄めない", () => {
  it("0円・負価格を除外", () => {
    const r = analyzeShop([
      { id: 1, name: "a", price: 0, stock: 1, visible: true },
      { id: 2, name: "b", price: 1000, stock: 1, visible: true },
      { id: 3, name: "c", price: -500, stock: 1, visible: true },
    ] as any, []);
    expect(r.price_stats).toEqual({ min: 1000, max: 1000, average: 1000 });
  });
});

describe("735 同名商品へ名前だけ明細を二重計上しない", () => {
  const items = [{ id: 1, name: "同名", stock: 0, visible: true, price: 100 }, { id: 2, name: "同名", stock: 0, visible: true, price: 100 }];
  const orders = [{ status: "ordered", items: [{ name: "同名", quantity: 10 }] }];
  it("reorderSuggestions", () => {
    const r: any = reorderSuggestions(items, orders);
    expect(r.count).toBe(0);
    expect(r.name_ambiguous_lines).toBe(1);
    expect(r.name_matched_lines).toBe(0);
  });
  it("slowMovingItems / priceChangeSimulator", () => {
    const s: any = slowMovingItems(items.map((i) => ({ ...i, stock: 5 })), orders);
    expect(s.name_ambiguous_lines).toBe(1);
    const p: any = priceChangeSimulator(items, orders, 10);
    expect(p.name_ambiguous_lines).toBe(1);
    expect(p.total_before_yen).toBe(0);
  });
});

describe("736 ピーク月同点は早い月（item_idは判定72で数値化）", () => {
  it("seasonalItemPlan / revenueConcentrationPlan", () => {
    const s: any = seasonalItemPlan([{ id: 12, name: "a" }], [
      { status: "ordered", ordered_at: "2026-03-01", items: [{ item_id: 12, quantity: 5 }] },
      { status: "ordered", ordered_at: "2026-01-01", items: [{ item_id: 12, quantity: 5 }] },
    ]);
    expect(s.items[0].item_id).toBe(12); // 判定72
    expect(s.items[0].peak_month).toBe(1);
    const r: any = revenueConcentrationPlan([{ id: 12, name: "a" }], [{ status: "ordered", items: [{ item_id: 12, quantity: 1, price: 100 }] }]);
    expect(r.top_items[0].item_id).toBe(12); // 判定72
  });
});

describe("737 LTV 合計0以下では集中度を定義しない", () => {
  it("top10_share_percent は null", () => {
    const r: any = customerLtvPlan([
      { status: "ordered", customer_id_hash: "a", amounts: { total: 100 } },
      { status: "ordered", customer_id_hash: "b", amounts: { total: -1000 } },
    ]);
    expect(r.total_sales_yen).toBe(-900);
    expect(r.top10_share_percent).toBeNull();
  });
});

describe("738 fulfillmentAging 未来注文を開示", () => {
  it("future_orders", () => {
    const r: any = fulfillmentAging([{ unique_key: "a", status: "ordered", ordered_at: "2027-01-01" }] as any, new Date("2026-12-14T00:00:00Z"));
    expect(r.future_orders).toBe(1);
    expect(r.undispatched).toBe(1);
  });
});

describe("739 数値パラメータの NaN・範囲外を日本語エラーにする", () => {
  it("bulkPriceAdjustPreview / salesGoalGap / priceChangeSimulator / campaignRoiPlan", () => {
    expect(() => bulkPriceAdjustPreview([], NaN)).toThrow(/percent/);
    expect(() => bulkPriceAdjustPreview([], 10, NaN)).toThrow(/round_to/);
    expect(() => salesGoalGap([], NaN, 10)).toThrow(/target_yen/);
    expect(() => priceChangeSimulator([], [], -100)).toThrow(/percent/);
    expect(() => campaignRoiPlan([], -100)).toThrow(/cost_yen/);
    expect(() => campaignRoiPlan([], 100, 150)).toThrow(/margin_percent/);
  });
});

describe("740 負在庫種類・種類数・負価格ソートの分離", () => {
  it("variationStockGaps は負在庫を在庫0に混ぜない", () => {
    const r: any = variationStockGaps([{ id: 1, name: "a", stock: 5, visible: true, variations: [{ id: 11, name: "赤", stock: -2 }, { id: 12, name: "青", stock: 7 }] }]);
    expect(r.items[0].zero_stock_variations).toEqual([]);
    expect(r.items[0].negative_stock_variations.length).toBe(1);
    expect(r.items[0].negative_stock_variations[0].stock).toBe(-2);
  });
  it("variationPriceSpread の variation_count は全種類数", () => {
    const r: any = variationPriceSpread([{ id: 1, name: "a", variations: [{ price: 100 }, { price: 1000 }, { price: null }] }], 3);
    expect(r.items[0].variation_count).toBe(3);
    expect(r.items[0].priced_variation_count).toBe(2);
  });
});
