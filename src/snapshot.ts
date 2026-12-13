/**
 * 書き込み前スナップショット＆undo手順（#48）。
 *
 * 書き込み系ツールは実行前に現在状態を取得し、結果に snapshot と
 * undo_instructions（戻し方）を含める。戻せる操作には undo_tool_call
 * （そのまま実行できる戻し用ツール呼び出し。confirm は含めないので、
 * 戻すときも通常どおり dry-run → confirm の手順を踏む）を添える。
 * 削除・キャンセル・発送等の戻せない操作は undoable:false と明記する。
 *
 * スナップショットには個人情報を含めない（注文系は呼び出し側で
 * マスキング済みの現在状態だけを渡すこと）。
 */

export interface Snapshot {
  taken_at: string;
  tool: string;
  target: string;
  /** 書き込み前の現在状態（変更対象フィールドを中心に抜粋）。 */
  before: unknown;
  undoable: boolean;
  undo_instructions: string[];
  /** 戻し用ツール呼び出し（confirm なし）。戻せない場合は null。 */
  undo_tool_call: { tool: string; arguments: Record<string, unknown> } | null;
}

function base(tool: string, target: string, before: unknown): Omit<Snapshot, "undoable" | "undo_instructions" | "undo_tool_call"> {
  return { taken_at: new Date().toISOString(), tool, target, before };
}

type Rec = Record<string, unknown>;

/** 商品編集（update_item）のスナップショット。変更項目の現在値だけを残す。 */
export function itemUpdateSnapshot(item: Rec, itemId: number, payload: Rec): Snapshot {
  const before: Rec = { item_id: itemId, title: item.title ?? item.name ?? null };
  const undoArgs: Rec = { item_id: itemId };
  for (const key of Object.keys(payload)) {
    before[key] = item[key] ?? null;
    // name はAPI応答では title の場合があるため読み替える。
    if (key === "name") before[key] = item.name ?? item.title ?? null;
    undoArgs[key] = before[key];
  }
  const notes = [
    "戻す場合は undo_tool_call の引数で update_item を dry-run → confirm=true の順に実行してください。",
  ];
  if (payload.price !== undefined) {
    notes.push("注意: 価格を戻しても、価格変更時に解除されたセール割引は復元されません。");
  }
  return {
    ...base("update_item", String(itemId), before),
    undoable: true,
    undo_instructions: notes,
    undo_tool_call: { tool: "update_item", arguments: undoArgs },
  };
}

/** 在庫設定（update_stock / bulk_update_stock）のスナップショット。 */
export function stockSnapshot(item: Rec, itemId: number, variationId: number | undefined): Snapshot {
  let beforeStock: unknown = item.stock ?? null;
  let variationName: unknown = null;
  if (variationId !== undefined && Array.isArray(item.variations)) {
    const v = (item.variations as Rec[]).find((x) => Number(x.id) === variationId);
    if (v) {
      beforeStock = v.stock ?? null;
      variationName = v.name ?? null;
    }
  }
  const undoArgs: Rec = { item_id: itemId, count: beforeStock };
  if (variationId !== undefined) undoArgs.variation_id = variationId;
  return {
    ...base("update_stock", variationId !== undefined ? `${itemId}:${variationId}` : String(itemId), {
      item_id: itemId,
      title: item.title ?? item.name ?? null,
      ...(variationId !== undefined ? { variation_id: variationId, variation_name: variationName } : {}),
      stock: beforeStock,
    }),
    undoable: typeof beforeStock === "number",
    undo_instructions: [
      typeof beforeStock === "number"
        ? "戻す場合は undo_tool_call の引数で update_stock を dry-run → confirm=true の順に実行してください（在庫は絶対値設定です）。その間に注文で在庫が動いた場合は、戻す前に現在在庫を再確認してください。"
        : "変更前の在庫数を取得できなかったため、自動の戻し手順は作れません。list_items / get_item で現在在庫を確認してから手動で設定し直してください。",
    ],
    undo_tool_call: typeof beforeStock === "number" ? { tool: "update_stock", arguments: undoArgs } : null,
  };
}

/** カテゴリ名変更（update_category）のスナップショット。 */
export function categorySnapshot(category: Rec, categoryId: number): Snapshot {
  return {
    ...base("update_category", String(categoryId), { category_id: categoryId, name: category.name ?? null }),
    undoable: typeof category.name === "string",
    undo_instructions: ["戻す場合は undo_tool_call の引数で update_category を dry-run → confirm=true の順に実行してください。"],
    undo_tool_call:
      typeof category.name === "string"
        ? { tool: "update_category", arguments: { category_id: categoryId, name: category.name } }
        : null,
  };
}

/** 種類編集（update_variation）のスナップショット。 */
export function variationSnapshot(variation: Rec, itemId: number, variationId: number, payload: Rec): Snapshot {
  const before: Rec = { item_id: itemId, variation_id: variationId, name: variation.name ?? null };
  const undoArgs: Rec = { item_id: itemId, variation_id: variationId };
  for (const key of Object.keys(payload)) {
    before[key] = variation[key] ?? null;
    undoArgs[key] = before[key];
  }
  return {
    ...base("update_variation", `${itemId}:${variationId}`, before),
    undoable: true,
    undo_instructions: ["戻す場合は undo_tool_call の引数で update_variation を dry-run → confirm=true の順に実行してください。"],
    undo_tool_call: { tool: "update_variation", arguments: undoArgs },
  };
}

/** 並び替え（reorder_variations / reorder_item_images）のスナップショット。 */
export function reorderSnapshot(
  tool: "reorder_variations" | "reorder_item_images",
  itemId: number,
  beforeIds: number[],
): Snapshot {
  const key = tool === "reorder_variations" ? "variation_ids" : "image_ids";
  return {
    ...base(tool, String(itemId), { item_id: itemId, [key]: beforeIds }),
    undoable: beforeIds.length > 0,
    undo_instructions: [
      beforeIds.length > 0
        ? `戻す場合は undo_tool_call の引数で ${tool} を dry-run → confirm=true の順に実行してください（全置換のため、変更前の全ID順序が必要です）。`
        : "変更前の並び順を取得できなかったため、自動の戻し手順は作れません。",
    ],
    undo_tool_call: beforeIds.length > 0 ? { tool, arguments: { item_id: itemId, [key]: beforeIds } } : null,
  };
}

/** ショップメモ（set_shop_memo）のスナップショット。注文者情報は含めない。 */
export function shopMemoSnapshot(uniqueKey: string, beforeText: string | null): Snapshot {
  return {
    ...base("set_shop_memo", uniqueKey, { unique_key: uniqueKey, text: beforeText }),
    undoable: beforeText !== null,
    undo_instructions: [
      beforeText !== null
        ? "戻す場合は undo_tool_call の引数で set_shop_memo を dry-run → confirm=true の順に実行してください。"
        : "変更前のメモ本文を注文詳細から取得できなかったため、自動の戻し手順は作れません（メモが元々空だった可能性もあります）。戻す場合は空文字で set_shop_memo を実行するとメモを削除できます。",
    ],
    undo_tool_call:
      beforeText !== null ? { tool: "set_shop_memo", arguments: { unique_key: uniqueKey, text: beforeText } } : null,
  };
}

/** カテゴリへの商品追加（add_item_to_category）のスナップショット。 */
export function categoryMembershipSnapshot(categoryId: number, itemId: number, wasMember: boolean): Snapshot {
  return {
    ...base("add_item_to_category", `${categoryId}:${itemId}`, {
      category_id: categoryId,
      item_id: itemId,
      was_member: wasMember,
    }),
    undoable: true,
    undo_instructions: [
      wasMember
        ? "変更前からこのカテゴリに付いていたため、今回の追加で状態は変わりません（戻し不要）。"
        : "戻す場合は remove_item_from_category（危険操作・既定無効。BASE_MCP_ENABLE_DELETE=1 等の有効化と confirm_target_id が必要）で外してください。",
    ],
    undo_tool_call: wasMember
      ? null
      : { tool: "remove_item_from_category", arguments: { category_id: categoryId, item_id: itemId } },
  };
}

/** 作成系（下書き・カテゴリ・種類・画像追加）のスナップショット。 */
export function creationSnapshot(tool: string, target: string, before: unknown, undoTool: string | null, note: string): Snapshot {
  return {
    ...base(tool, target, before),
    undoable: undoTool !== null,
    undo_instructions: [note],
    undo_tool_call: undoTool ? { tool: undoTool, arguments: {} } : null,
  };
}

/**
 * 危険操作のスナップショット。preview の現在状態（マスキング済み）をそのまま残し、
 * reversibility（"可" / "一部可" / "不可"）から undo 可否を明記する。
 */
export function dangerousSnapshot(
  tool: string,
  targetId: string,
  current: unknown,
  reversibility: string,
): Snapshot {
  const undoable = reversibility === "可";
  const partial = reversibility === "一部可";
  return {
    ...base(tool, targetId, current ?? null),
    undoable,
    undo_instructions: [
      undoable
        ? "この操作は戻せます。snapshot.before の変更前状態を見て、対応する操作（再切替・再追加等）を通常の確認手順で実行してください。"
        : partial
          ? "undo不可（一部のみ戻せます）: 値そのものは snapshot.before を使って再設定できますが、購入者へ送られた通知メールや決済金額の変更は取り消せません。"
          : "undo不可: この操作は取り消せません。snapshot.before は変更前状態の記録としてのみ使えます（復元はできません）。",
    ],
    undo_tool_call: null,
  };
}
