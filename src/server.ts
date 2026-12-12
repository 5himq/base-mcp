/**
 * BASE向け日本語MCPサーバー（読み取り専用）。
 *
 * 設計原則:
 * - ローカル実行（stdio）。Personal Access Token は利用者のPC内だけに置き、
 *   第三者クラウドに預けない。
 * - 読み取り専用ツールのみ。書き込み系（商品作成・更新・削除・発送・
 *   キャンセル等）は未実装で、設計メモ（docs/design-notes.md）に残す。
 * - 注文者情報はマスキング既定。明示指定時のみそのまま返す。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BaseClient, BaseApiError } from "./client.js";
import { maskPersonalInfo } from "./masking.js";
import { summarizeSales, findLowStock, analyzeShop, findUndispatched, analyzeCustomers, analyzeBestSellers, analyzeCategories, analyzeCampaign, analyzeSeasonality, buildSalesReport, type OrderSummaryLike, type ItemLike, type OrderDetailLike } from "./analysis.js";
import { sendWebhook } from "./webhook.js";
import { suggestItemCopy, suggestPrice } from "./suggest.js";
import { createHash } from "node:crypto";
import { compactValue } from "./compact.js";

export const SERVER_NAME = "base-mcp-jp";
export const SERVER_VERSION = "0.5.0";

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

function err(e: unknown): ToolResult {
  const message =
    e instanceof BaseApiError
      ? e.message
      : `予期しないエラーが発生しました: ${(e as Error).message ?? String(e)}`;
  return { content: [{ type: "text", text: message }], isError: true };
}

function maybeCompact(data: unknown, compact?: boolean): unknown {
  return compact ? compactValue(data) : data;
}

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

export interface ServerOptions {
  /** 多店舗用にトークンからクライアントを作る工場（テスト時に差し替える）。 */
  clientFactory?: (token: string) => BaseClient;
}

export function createServer(client: BaseClient, options: ServerOptions = {}): McpServer {
  const clientFactory = options.clientFactory ?? ((token: string) => new BaseClient({ token }));

  async function fetchItems(c: BaseClient, maxItems: number): Promise<ItemLike[]> {
    const items: ItemLike[] = [];
    for (let offset = 0; offset < maxItems; offset += 100) {
      const batch = await c.get<ItemLike[]>("/api/items", { limit: Math.min(100, maxItems - offset), offset });
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  }

  async function fetchOrders(
    c: BaseClient,
    from?: string,
    to?: string,
    maxPages = 5,
  ): Promise<{ orders: OrderSummaryLike[]; truncated: boolean }> {
    const orders: OrderSummaryLike[] = [];
    let truncated = false;
    for (let page = 1; page <= maxPages; page++) {
      const data = await c.post<{ orders: OrderSummaryLike[]; pagination?: { has_next?: boolean } }>(
        "/api/orders/search",
        { ordered_from_date: from, ordered_to_date: to, limit: 200, page, sort: "ordered_desc" },
      );
      orders.push(...(data.orders ?? []));
      if (!data.pagination?.has_next) break;
      if (page === maxPages) truncated = true;
    }
    return { orders, truncated };
  }

  async function fetchOrderDetails(orders: OrderSummaryLike[], maxDetails: number): Promise<OrderDetailLike[]> {
    const targets = orders.filter((o) => o.status !== "cancelled").slice(0, maxDetails);
    const details: OrderDetailLike[] = [];
    for (const o of targets) details.push(await client.get<OrderDetailLike>(`/api/orders/${encodeURIComponent(o.unique_key)}`));
    return details;
  }
  function writeGate(confirm?: boolean): ToolResult | null {
    if (!confirm) return null;
    if (process.env.BASE_MCP_ENABLE_WRITE !== "1") {
      return err(new Error("書き込みは無効です。環境変数 BASE_MCP_ENABLE_WRITE=1 を設定し、必要なスコープのトークンを使ってください。"));
    }
    return null;
  }

  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    "get_shop",
    {
      title: "ショップ情報取得",
      description:
        "認証中のアカウントとショップ情報（ショップ名・公開URLなど）を取得します。" +
        "接続確認や、どのショップを操作しているか確かめたいときに最初に使ってください。" +
        "必要なスコープ: user.read。",
      inputSchema: {},
      annotations: readOnly,
    },
    async () => {
      try {
        return ok(await client.get("/api/user"));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "list_items",
    {
      title: "商品一覧取得",
      description:
        "ショップの商品を一覧で取得します（公開・非公開の両方が対象）。" +
        "商品の棚卸し、在庫や価格の確認、告知文の材料集めに使ってください。" +
        "必要なスコープ: items.read。",
      inputSchema: {
        visible: z
          .boolean()
          .optional()
          .describe("公開状態での絞り込み。true=公開中のみ、false=非公開のみ。省略時は両方。"),
        category_id: z.number().int().min(0).optional().describe("絞り込み対象のカテゴリID（配下カテゴリも含む）。"),
        order: z
          .enum(["list_order", "created", "modified"])
          .optional()
          .describe("並び替え基準。list_order=表示順（既定）、created=作成日時、modified=最終更新日時。"),
        sort: z.enum(["asc", "desc"]).optional().describe("並び順。asc=昇順（既定）、desc=降順。"),
        limit: z.number().int().min(1).max(100).optional().describe("取得件数（1〜100、既定20）。"),
        offset: z.number().int().min(0).max(1_000_000).optional().describe("取得開始位置（既定0）。"),
        compact: z.boolean().optional().describe("trueで説明文・画像等を落とした軽量出力（トークン節約）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        return ok(maybeCompact(
          await client.get("/api/items", {
            visible: args.visible === undefined ? undefined : String(args.visible),
            category_id: args.category_id,
            order: args.order,
            sort: args.sort,
            limit: args.limit,
            offset: args.offset,
          }), args.compact));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "get_item",
    {
      title: "商品詳細取得",
      description:
        "商品IDを指定して商品の詳細（価格・在庫・種類・画像・カテゴリ・オプション）を取得します。" +
        "特定商品の在庫確認や説明文の見直しに使ってください。必要なスコープ: items.read。",
      inputSchema: {
        item_id: z.number().int().min(0).describe("商品ID。list_items で確認できます。"),
        compact: z.boolean().optional().describe("trueで軽量出力（トークン節約）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        return ok(maybeCompact(await client.get(`/api/items/${args.item_id}`), args.compact));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "list_categories",
    {
      title: "カテゴリ一覧取得",
      description:
        "ショップの商品カテゴリを一覧で取得します。" +
        "カテゴリ構成の確認や、list_items の category_id を調べるときに使ってください。" +
        "必要なスコープ: items.read。",
      inputSchema: {},
      annotations: readOnly,
    },
    async () => {
      try {
        return ok(await client.get("/api/item_categories"));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "search_orders",
    {
      title: "注文一覧・検索",
      description:
        "注文を検索して一覧で取得します。注文日の範囲・状態・キーワードで絞り込めます（範囲省略時は直近3ヶ月、最長1年）。" +
        "未発送の確認、入金待ちの判別、売上集計の材料集めに使ってください。" +
        "注文者情報（氏名・住所・電話・メール）は既定でマスキングされます。" +
        "必要なスコープ: orders.read。",
      inputSchema: {
        keyword: z.string().max(255).optional().describe("キーワード（注文番号・商品名など）。"),
        ordered_from_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("注文日の範囲開始（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("注文日の範囲終了（YYYY-MM-DD、JST）。省略時は当日。開始日の1年後以降は指定不可。"),
        statuses: z
          .array(z.enum(["ordered", "dispatched", "cancelled"]))
          .optional()
          .describe("注文状態での絞り込み。ordered=発送待ち、dispatched=発送済み、cancelled=キャンセル済み。"),
        limit: z.number().int().min(1).max(200).optional().describe("1ページあたりの取得件数（1〜200）。"),
        page: z.number().int().min(1).max(500).optional().describe("ページ番号（1始まり、最大500）。"),
        include_personal_info: z
          .boolean()
          .optional()
          .describe("true のときだけ注文者情報をマスキングせずに返します。既定は false（マスキングあり）。発送作業など本当に必要なときだけ指定してください。"),
        compact: z.boolean().optional().describe("trueで注文者情報等を落とした軽量出力（トークン節約）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const { include_personal_info, compact, ...body } = args;
        const data = await client.post("/api/orders/search", body);
        const unmaskAllowed = process.env.BASE_MCP_UNMASK === "1";
        const masked = include_personal_info && unmaskAllowed ? data : maskPersonalInfo(data);
        return ok(maybeCompact(masked, compact));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "sales_summary",
    {
      title: "売上集計",
      description:
        "指定期間の注文を取得し、売上合計・件数・平均単価・日別売上・決済手段別・未発送一覧をローカル計算で集計します。" +
        "BASE API に分析系エンドポイントがないため、このツールが運営判断用の集計を補います。" +
        "「今月の売上は？」「未発送は残ってる？」といった確認に使ってください。" +
        "注文者情報は返しません。必要なスコープ: orders.read。",
      inputSchema: {
        ordered_from_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。範囲は最長1年。"),
        max_pages: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("取得する最大ページ数（1ページ200件、既定5ページ=最大1000件）。件数が多いショップでは増やしてください。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const maxPages = args.max_pages ?? 5;
        const orders: OrderSummaryLike[] = [];
        let truncated = false;
        for (let page = 1; page <= maxPages; page++) {
          const data = await client.post<{ orders: OrderSummaryLike[]; pagination?: { has_next?: boolean } }>(
            "/api/orders/search",
            {
              ordered_from_date: args.ordered_from_date,
              ordered_to_date: args.ordered_to_date,
              limit: 200,
              page,
              sort: "ordered_desc",
            },
          );
          orders.push(...(data.orders ?? []));
          if (!data.pagination?.has_next) break;
          if (page === maxPages) truncated = true;
        }
        return ok({
          period: { from: args.ordered_from_date ?? null, to: args.ordered_to_date ?? null },
          fetched_orders: orders.length,
          truncated,
          ...(truncated
            ? { note: "取得上限に達したため集計は途中までです。max_pages を増やすか期間を絞ってください。" }
            : {}),
          summary: summarizeSales(orders),
        });
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "low_stock_items",
    {
      title: "在庫僅少抽出",
      description:
        "在庫がしきい値以下の商品・種類を抽出します（売り切れ=0を含みます）。" +
        "イベント前の在庫チェック、再入荷・補充の判断、売り越し防止に使ってください。" +
        "必要なスコープ: items.read。",
      inputSchema: {
        threshold: z
          .number()
          .int()
          .min(0)
          .max(10000)
          .optional()
          .describe("在庫僅少とみなすしきい値（既定5）。この値以下の在庫を抽出します。"),
        include_hidden: z
          .boolean()
          .optional()
          .describe("非公開商品も対象にするか（既定 true）。公開中だけ見たい場合は false。"),
        max_items: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("走査する商品の最大件数（既定200）。商品数が多いショップでは増やしてください。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const threshold = args.threshold ?? 5;
        const maxItems = args.max_items ?? 200;
        const items: ItemLike[] = [];
        for (let offset = 0; offset < maxItems; offset += 100) {
          const batch = await client.get<ItemLike[]>("/api/items", {
            visible: args.include_hidden === false ? "true" : undefined,
            limit: Math.min(100, maxItems - offset),
            offset,
          });
          items.push(...batch);
          if (batch.length < 100) break;
        }
        const low = findLowStock(items, threshold);
        return ok({
          threshold,
          scanned_items: items.length,
          low_stock_count: low.length,
          sold_out_count: low.filter((e) => e.stock === 0).length,
          items: low,
        });
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool("notify_low_stock", {
    title: "在庫アラートをSlack/Discordへ通知",
    description: "在庫僅少・売り切れをSlackまたはDiscordのWebhookへ通知します。環境変数BASE_MCP_WEBHOOK_URLが必要です。dry_run=trueで送信せず本文だけ確認できます。",
    inputSchema: {
      threshold: z.number().int().min(0).max(1000).optional(),
      dry_run: z.boolean().optional().describe("trueで送信せず通知本文だけ返します。"),
    },
    annotations: { readOnlyHint: false },
  }, async (args) => {
    try {
      const items = await fetchItems(client, 200);
      const low = findLowStock(items, args.threshold ?? 5);
      const text = low.length ? `在庫アラート: ${low.length}件\n` + low.map((e)=>`- ${e.item_name} 在庫${e.stock}`).join("\n") : "在庫アラート: 対象なし";
      if (args.dry_run) return ok({ dry_run: true, count: low.length, text });
      await sendWebhook(text);
      return ok({ notified: true, count: low.length });
    } catch (e) { return err(e); }
  });

  server.registerTool(
    "shop_insights",
    {
      title: "ショップ分析・改善提案",
      description:
        "商品と直近の注文をローカル計算で分析し、未発送・売り切れ・在庫僅少・説明文なし・画像なし・非公開放置を洗い出して日本語の改善提案を返します。" +
        "「ショップの改善点を教えて」「何から直せばいい？」といった運営判断に使ってください。注文者情報は返しません。" +
        "必要なスコープ: items.read / orders.read。",
      inputSchema: {
        threshold: z.number().int().min(0).max(10000).optional().describe("在庫僅少のしきい値（既定5）。"),
        max_items: z.number().int().min(1).max(1000).optional().describe("走査する商品の最大件数（既定200）。"),
        ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("売上集計開始日（YYYY-MM-DD、JST）。"),
        ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("売上集計終了日（YYYY-MM-DD、JST）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const maxItems = args.max_items ?? 200;
        const items: ItemLike[] = [];
        for (let offset = 0; offset < maxItems; offset += 100) {
          const batch = await client.get<ItemLike[]>("/api/items", { limit: Math.min(100, maxItems - offset), offset });
          items.push(...batch);
          if (batch.length < 100) break;
        }
        const data = await client.post<{ orders: OrderSummaryLike[] }>("/api/orders/search", {
          ordered_from_date: args.ordered_from_date,
          ordered_to_date: args.ordered_to_date,
          limit: 200,
          page: 1,
          sort: "ordered_desc",
        });
        return ok(analyzeShop(items, data.orders ?? [], args.threshold ?? 5));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "create_item_draft",
    {
      title: "商品下書き作成（非公開固定）",
      description:
        "商品を非公開の下書きとして作成します。BASE API仕様上、作成時は常に非公開です。公開はこのツールではできません。" +
        "安全のため、環境変数 BASE_MCP_ENABLE_WRITE=1 が必要で、confirm=true を指定しない限りプレビュー（dry-run）だけを返します。" +
        "必要なスコープ: items.create。",
      inputSchema: {
        name: z.string().min(1).max(255).describe("商品名。"),
        price: z.number().int().min(0).max(100_000_000).describe("価格（円）。"),
        stock: z.number().int().min(0).max(1_000_000).optional().describe("在庫数（既定0）。"),
        detail: z.string().max(100_000).optional().describe("商品説明文。"),
        identifier: z.string().max(255).optional().describe("商品コード（任意）。"),
        confirm: z.boolean().optional().describe("trueのときだけ実際に作成します。省略時はプレビューだけ返します。"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const payload = {
          name: args.name,
          price: args.price,
          stock: args.stock ?? 0,
          ...(args.detail !== undefined ? { detail: args.detail } : {}),
          ...(args.identifier !== undefined ? { identifier: args.identifier } : {}),
          visible: false,
        };
        if (!args.confirm) {
          return ok({ dry_run: true, will_create_visible: false, payload, note: "プレビューです。作成するには confirm=true を指定してください。作成しても非公開のままです。" });
        }
        if (process.env.BASE_MCP_ENABLE_WRITE !== "1") {
          return err(new Error("書き込みは無効です。環境変数 BASE_MCP_ENABLE_WRITE=1 を設定し、items.create スコープのトークンを使ってください。"));
        }
        const created = await client.post("/api/items", payload);
        return ok({ dry_run: false, created_visible: false, item: compactValue(created) });
      } catch (e) {
        return err(e);
      }
    },
  );


  server.registerTool("notify_undispatched", {
    title: "未発送アラートをSlack/Discordへ通知",
    description:
      "未発送注文を古い順に抽出し、SlackまたはDiscordのWebhookへ通知します。注文者情報は含めません（注文キー・経過日数・金額のみ）。" +
      "環境変数BASE_MCP_WEBHOOK_URLが必要です。dry_run=trueで送信せず本文だけ確認できます。必要なスコープ: orders.read。",
    inputSchema: {
      min_age_days: z.number().int().min(0).max(365).optional().describe("この日数以上滞留した未発送だけ通知（既定0=全件）。"),
      ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("検索開始日（YYYY-MM-DD、JST）。"),
      ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("検索終了日（YYYY-MM-DD、JST）。"),
      dry_run: z.boolean().optional().describe("trueで送信せず通知本文だけ返します。"),
    },
    annotations: { readOnlyHint: false },
  }, async (args) => {
    try {
      const { orders } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date);
      const list = findUndispatched(orders).filter((e) => e.age_days >= (args.min_age_days ?? 0));
      const text = list.length
        ? `未発送アラート: ${list.length}件\n` + list.slice(0, 20).map((e) => `- ${e.unique_key} ${e.age_days}日経過 ${e.total.toLocaleString("ja-JP")}円`).join("\n")
        : "未発送アラート: 対象なし";
      if (args.dry_run) return ok({ dry_run: true, count: list.length, undispatched: list, text });
      await sendWebhook(text);
      return ok({ notified: true, count: list.length });
    } catch (e) { return err(e); }
  });

  server.registerTool("notify_daily_sales", {
    title: "売上レポートをSlack/Discordへ通知",
    description:
      "指定期間（既定は直近7日相当の検索範囲）の売上集計をSlackまたはDiscordのWebhookへ通知します。注文者情報は含めません。" +
      "環境変数BASE_MCP_WEBHOOK_URLが必要です。dry_run=trueで送信せず本文だけ確認できます。必要なスコープ: orders.read。",
    inputSchema: {
      ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計開始日（YYYY-MM-DD、JST）。"),
      ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計終了日（YYYY-MM-DD、JST）。"),
      dry_run: z.boolean().optional().describe("trueで送信せず通知本文だけ返します。"),
    },
    annotations: { readOnlyHint: false },
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date);
      const s = summarizeSales(orders);
      const text =
        `売上レポート: ${s.total_sales.toLocaleString("ja-JP")}円 / ${s.order_count}件（平均${s.average_order_value.toLocaleString("ja-JP")}円）` +
        `\n未発送: ${s.undispatched_count}件` + (truncated ? "\n※取得上限のため途中集計です" : "");
      if (args.dry_run) return ok({ dry_run: true, summary: s, truncated, text });
      await sendWebhook(text);
      return ok({ notified: true, summary: s, truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool(
    "multi_shop_summary",
    {
      title: "多店舗サマリー",
      description:
        "複数ショップの売上・未発送・在庫僅少をまとめて集計します。" +
        "環境変数 BASE_MCP_SHOPS に店舗エイリアスをカンマ区切りで並べ、各トークンを BASE_MCP_TOKEN_<エイリアス大文字> に設定してください。" +
        "未設定時は既定トークンの1店舗だけを集計します。トークンの値は返しません。必要なスコープ: user.read / items.read / orders.read。",
      inputSchema: {
        threshold: z.number().int().min(0).max(10000).optional().describe("在庫僅少のしきい値（既定5）。"),
        ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計開始日（YYYY-MM-DD、JST）。"),
        ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計終了日（YYYY-MM-DD、JST）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const aliases = (process.env.BASE_MCP_SHOPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        const shops: Array<{ alias: string; client: BaseClient }> = [];
        if (aliases.length === 0) {
          shops.push({ alias: "default", client });
        } else {
          for (const alias of aliases) {
            const envKey = `BASE_MCP_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
            const token = process.env[envKey];
            if (!token) return err(new Error(`店舗「${alias}」のトークンが未設定です。環境変数 ${envKey} を設定してください。`));
            shops.push({ alias, client: clientFactory(token) });
          }
        }
        const results = [];
        let totalSales = 0;
        let totalOrders = 0;
        let totalUndispatched = 0;
        for (const shop of shops) {
          try {
            const user = await shop.client.get<{ shop?: { name?: string; url?: string } }>("/api/user");
            const { orders } = await fetchOrders(shop.client, args.ordered_from_date, args.ordered_to_date);
            const items = await fetchItems(shop.client, 200);
            const s = summarizeSales(orders);
            totalSales += s.total_sales;
            totalOrders += s.order_count;
            totalUndispatched += s.undispatched_count;
            results.push({
              alias: shop.alias,
              shop_name: user.shop?.name ?? null,
              shop_url: user.shop?.url ?? null,
              sales: s,
              low_stock_count: findLowStock(items, args.threshold ?? 5).length,
            });
          } catch (e) {
            results.push({ alias: shop.alias, error: e instanceof Error ? e.message : String(e) });
          }
        }
        return ok({
          shop_count: shops.length,
          totals: { total_sales: totalSales, order_count: totalOrders, undispatched_count: totalUndispatched },
          shops: results,
        });
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "suggest_item_copy",
    {
      title: "商品説明・タイトル補助",
      description:
        "商品名と特徴から、SEOタイトル候補・説明文下書き・チェックリストをローカル生成します。外部AIは呼ばず、入力された事実だけを使います。" +
        "item_idを指定すると既存商品の説明文・画像の不足も指摘します。必要なスコープ: items.read（item_id指定時）。",
      inputSchema: {
        name: z.string().min(1).max(255).optional().describe("商品名。item_id指定時は省略可。"),
        item_id: z.number().int().min(0).optional().describe("既存商品ID。指定時は商品情報を読み取って不足を指摘します。"),
        features: z.array(z.string().max(255)).max(20).optional().describe("特徴の箇条書き（事実のみ）。"),
        target: z.string().max(100).optional().describe("対象・用途（例: 同人イベント参加者向け）。"),
        tone: z.enum(["polite", "casual", "creator"]).optional().describe("文体。polite=丁寧、casual=くだけた、creator=頒布向け。"),
        price: z.number().int().min(0).optional().describe("価格（円）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        let name = args.name;
        let currentDetail: string | null | undefined;
        let imageCount: number | undefined;
        let price = args.price;
        if (args.item_id !== undefined) {
          const item = await client.get<{ name: string; detail?: string | null; images?: unknown[]; price?: number }>(`/api/items/${args.item_id}`);
          name = name ?? item.name;
          currentDetail = item.detail;
          imageCount = item.images?.length ?? 0;
          price = price ?? item.price;
        }
        if (!name) return err(new Error("name か item_id のどちらかが必要です。"));
        return ok(suggestItemCopy({ name, features: args.features, target: args.target, tone: args.tone, price, currentDetail, imageCount }));
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "suggest_price",
    {
      title: "価格提案",
      description:
        "原価・送料・手数料率・目標利益率から損益分岐と価格候補をローカル計算します。競合価格を渡すと中央値などの参考統計も返します。" +
        "手数料率は公式情報で確認した値を fee_rate_percent に入れてください。",
      inputSchema: {
        cost: z.number().int().min(0).describe("原価（円、1個あたり）。"),
        shipping_cost: z.number().int().min(0).optional().describe("送料負担（円、既定0）。"),
        fee_rate_percent: z.number().min(0).max(99).optional().describe("手数料率（%、既定0）。現行手数料を確認して入れてください。"),
        target_margin_percent: z.number().min(0).max(99).optional().describe("目標利益率（%、既定30）。"),
        competitor_prices: z.array(z.number().int().min(1)).max(100).optional().describe("競合価格の一覧（円、任意）。"),
        desired_price: z.number().int().min(1).optional().describe("検討中の価格（円）。利益率を評価します。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        return ok(suggestPrice({
          cost: args.cost,
          shippingCost: args.shipping_cost,
          feeRatePercent: args.fee_rate_percent,
          targetMarginPercent: args.target_margin_percent,
          competitorPrices: args.competitor_prices,
          desiredPrice: args.desired_price,
        }));
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "customer_insights",
    {
      title: "リピーター分析（ハッシュ化）",
      description:
        "注文からリピーター率と購入回数上位を集計します。顧客はハッシュ化IDでのみ表示し、氏名・住所・メールアドレスそのものは返しません。" +
        "必要なスコープ: orders.read。",
      inputSchema: {
        ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計開始日（YYYY-MM-DD、JST）。"),
        ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計終了日（YYYY-MM-DD、JST）。"),
        max_pages: z.number().int().min(1).max(20).optional().describe("取得する最大ページ数（既定5）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
        const insights = analyzeCustomers(
          orders as Array<OrderSummaryLike & { customer?: { mail_address?: string | null } }>,
          (mail) => createHash("sha256").update(mail).digest("hex").slice(0, 12),
        );
        return ok({ ...insights, truncated });
      } catch (e) { return err(e); }
    },
  );


  server.registerTool("get_order", {
    title: "注文詳細取得",
    description: "注文キーで注文明細・配送・決済内訳を取得します。注文者情報は既定でマスキングされ、環境変数BASE_MCP_UNMASK=1許可時のみそのまま返します。必要なスコープ: orders.read。",
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("注文キー。search_ordersで確認できます。"),
      include_personal_info: z.boolean().optional().describe("trueでも環境変数許可がない限りマスキングされます。"),
      compact: z.boolean().optional(),
    }, annotations: readOnly,
  }, async (args) => {
    try {
      const data = await client.get(`/api/orders/${encodeURIComponent(args.unique_key)}`);
      const masked = args.include_personal_info && process.env.BASE_MCP_UNMASK === "1" ? data : maskPersonalInfo(data);
      return ok(maybeCompact(masked, args.compact));
    } catch (e) { return err(e); }
  });

  server.registerTool("list_item_images", {
    title: "商品画像一覧取得", description: "商品の画像一覧を取得します。画像不足チェックや並び順確認に使ってください。必要なスコープ: items.read。",
    inputSchema: { item_id: z.number().int().min(0) }, annotations: readOnly,
  }, async (args) => { try { return ok(await client.get(`/api/items/${args.item_id}/images`)); } catch (e) { return err(e); } });

  server.registerTool("list_item_variations", {
    title: "商品種類一覧取得", description: "商品の種類（バリエーション）一覧と種類別在庫を取得します。必要なスコープ: items.read。",
    inputSchema: { item_id: z.number().int().min(0) }, annotations: readOnly,
  }, async (args) => { try { return ok(await client.get(`/api/items/${args.item_id}/variations`)); } catch (e) { return err(e); } });

  server.registerTool("get_category", {
    title: "カテゴリ詳細取得", description: "カテゴリIDでカテゴリ詳細を取得します。必要なスコープ: items.read。",
    inputSchema: { category_id: z.number().int().min(0) }, annotations: readOnly,
  }, async (args) => { try { return ok(await client.get(`/api/item_categories/${args.category_id}`)); } catch (e) { return err(e); } });

  server.registerTool("list_delivery_companies", {
    title: "配送業者一覧取得", description: "発送時に指定できる配送業者一覧を取得します。必要なスコープ: orders.read。",
    inputSchema: {}, annotations: readOnly,
  }, async () => { try { return ok(await client.get("/api/delivery_companies")); } catch (e) { return err(e); } });

  server.registerTool("update_stock", {
    title: "在庫設定（要有効化）",
    description: "商品本体または種類の在庫数を絶対値で設定します。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueの二段階が必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: {
      item_id: z.number().int().min(1), count: z.number().int().min(0).max(100000),
      variation_id: z.number().int().min(0).optional().describe("種類を持つ商品では必須。"),
      confirm: z.boolean().optional(),
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      const payload = { count: args.count, ...(args.variation_id !== undefined ? { variation_id: args.variation_id } : {}) };
      if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, payload, note: "プレビューです。実行するにはconfirm=trueを指定してください。" });
      const gate = writeGate(args.confirm); if (gate) return gate;
      return ok({ dry_run: false, result: await client.put(`/api/items/${args.item_id}/stock`, payload) });
    } catch (e) { return err(e); }
  });

  server.registerTool("update_item", {
    title: "商品編集（要有効化）",
    description: "商品名・説明文・商品コード・価格・同時購入上限を編集します。指定した項目だけ変更します。価格指定時は適用中のセール割引が解除されます。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: {
      item_id: z.number().int().min(1),
      name: z.string().min(1).max(255).optional(),
      detail: z.string().max(65535).nullable().optional(),
      identifier: z.string().max(50).regex(/^[a-zA-Z0-9_-]+$/).nullable().optional(),
      price: z.number().int().min(50).max(100000000).optional(),
      quantity_limit: z.number().int().min(1).max(100).nullable().optional(),
      confirm: z.boolean().optional(),
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      const { item_id, confirm, ...payload } = args;
      if (Object.keys(payload).length === 0) return err(new Error("変更する項目を1つ以上指定してください。"));
      if (!confirm) return ok({ dry_run: true, item_id, payload, warning: payload.price !== undefined ? "価格変更でセール割引が解除されます。" : null });
      const gate = writeGate(confirm); if (gate) return gate;
      return ok({ dry_run: false, result: await client.post(`/api/items/${item_id}`, payload) });
    } catch (e) { return err(e); }
  });

  server.registerTool("create_category", {
    title: "カテゴリ作成（要有効化）",
    description: "カテゴリを作成します。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
    inputSchema: {
      name: z.string().min(1).max(30),
      parent_id: z.number().int().min(0).nullable().optional(),
      confirm: z.boolean().optional(),
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      const payload = { name: args.name, ...(args.parent_id !== undefined ? { parent_id: args.parent_id } : {}) };
      if (!args.confirm) return ok({ dry_run: true, payload });
      const gate = writeGate(args.confirm); if (gate) return gate;
      return ok({ dry_run: false, result: await client.post("/api/item_categories", payload) });
    } catch (e) { return err(e); }
  });

  server.registerTool("set_shop_memo", {
    title: "注文ショップメモ更新（要有効化）",
    description: "注文のショップ内部メモを設定します。空文字で削除します。購入者へメールは送られません。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: orders.read / orders.update。",
    inputSchema: {
      unique_key: z.string().min(1).max(64), text: z.string().max(1000), confirm: z.boolean().optional(),
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      if (!args.confirm) return ok({ dry_run: true, unique_key: args.unique_key, text_length: args.text.length });
      const gate = writeGate(args.confirm); if (gate) return gate;
      const result = await client.put(`/api/orders/${encodeURIComponent(args.unique_key)}/shop_memo`, { text: args.text });
      return ok({ dry_run: false, result: result ?? { updated: true } });
    } catch (e) { return err(e); }
  });

  const periodSchema = {
    ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    max_pages: z.number().int().min(1).max(20).optional(),
  };

  server.registerTool("best_sellers", {
    title: "売れ筋・死に筋分析",
    description: "注文明細を取得して商品別売上ランキングと、期間内に売れなかった公開在庫（死に筋候補）を集計します。明細取得は注文件数分のAPI呼び出しになるためmax_order_detailsで上限を指定してください。必要なスコープ: orders.read / items.read。",
    inputSchema: { ...periodSchema, max_order_details: z.number().int().min(1).max(200).optional().describe("明細取得する注文の上限（既定50）。"), max_items: z.number().int().min(1).max(1000).optional() },
    annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      const details = await fetchOrderDetails(orders, args.max_order_details ?? 50);
      const items = await fetchItems(client, args.max_items ?? 200);
      return ok({ ...analyzeBestSellers(details, items), fetched_orders: orders.length, truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool("category_insights", {
    title: "カテゴリ別分析",
    description: "カテゴリ別の商品数・在庫金額・説明文/画像不足を集計します。max_order_detailsを指定すると注文明細からカテゴリ別売上も集計します。必要なスコープ: items.read / orders.read。",
    inputSchema: { ...periodSchema, max_items: z.number().int().min(1).max(1000).optional(), max_order_details: z.number().int().min(0).max(200).optional().describe("0で明細取得なし（既定0）。") },
    annotations: readOnly,
  }, async (args) => {
    try {
      const items = await fetchItems(client, args.max_items ?? 200);
      let details: OrderDetailLike[] = [];
      if ((args.max_order_details ?? 0) > 0) {
        const { orders } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
        details = await fetchOrderDetails(orders, args.max_order_details!);
      }
      return ok(analyzeCategories(items as never, details));
    } catch (e) { return err(e); }
  });

  server.registerTool("campaign_report", {
    title: "キャンペーン・流入分析",
    description: "クーポン/コイン割引の利用状況、流入元ドメイン、注文経路別売上を集計します。キャンペーン期間を指定して前後比較に使ってください。必要なスコープ: orders.read。",
    inputSchema: periodSchema, annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      return ok({ ...analyzeCampaign(orders as OrderDetailLike[]), truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool("seasonal_forecast", {
    title: "月別・曜日別推移と単純見込み",
    description: "月別・曜日別売上推移と直近月平均による翌月見込みを返します。単純平均の目安であり、イベント等の要因は含みません。必要なスコープ: orders.read。",
    inputSchema: periodSchema, annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      return ok({ ...analyzeSeasonality(orders), truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool("sales_report", {
    title: "売上レポート生成（Markdown/CSV）",
    description: "売上・未発送・クーポン・日別/月別推移をMarkdownまたはCSVレポートとして生成します。個人情報は含みません。定期レポートの材料に使ってください。必要なスコープ: orders.read。",
    inputSchema: { ...periodSchema, format: z.enum(["markdown", "csv"]).optional() },
    annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      return ok({ format: args.format ?? "markdown", truncated, report: buildSalesReport(orders as OrderDetailLike[], args.format ?? "markdown") });
    } catch (e) { return err(e); }
  });

  server.registerTool("competitor_price_check", {
    title: "競合価格ポジション確認",
    description: "自商品価格と、利用者が調べた競合価格一覧を比較し、中央値との差と位置づけを返します。競合サイトの自動取得はしません。",
    inputSchema: {
      item_id: z.number().int().min(0).optional(),
      own_price: z.number().int().min(1).optional(),
      competitor_prices: z.array(z.number().int().min(1)).min(1).max(100),
    }, annotations: readOnly,
  }, async (args) => {
    try {
      let own = args.own_price;
      if (own === undefined && args.item_id !== undefined) {
        const item = await client.get<{ price?: number }>(`/api/items/${args.item_id}`);
        own = item.price;
      }
      if (!own) return err(new Error("own_price か item_id のどちらかが必要です。"));
      const sorted = [...args.competitor_prices].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const cheaper = sorted.filter((p) => p < own!).length;
      return ok({
        own_price: own, competitor_count: sorted.length,
        competitor_min: sorted[0], competitor_median: median, competitor_max: sorted[sorted.length - 1],
        diff_from_median_yen: own - median,
        diff_from_median_percent: Math.round((own - median) / median * 1000) / 10,
        cheaper_competitors: cheaper,
        position: own < median ? "中央値より安い" : own > median ? "中央値より高い" : "中央値と同額",
        note: "競合価格は利用者入力です。自動取得・価格の断定はしません。",
      });
    } catch (e) { return err(e); }
  });


  const writeAnn = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
  const idPat = /^[a-zA-Z0-9_-]+$/;
  // 種類・画像・カテゴリ編集・並び順・ファイル・一括（v0.5.0、全て要有効化＋confirm、省略時dry-run）
  server.registerTool("add_variation", {
    title: "種類追加（要有効化）",
    description: "商品に種類を追加します。在庫は作成直後0で、update_stockで設定してください。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1), name: z.string().min(1).max(255),
      identifier: z.string().max(50).regex(idPat).nullable().optional(),
      barcode: z.string().max(50).regex(idPat).nullable().optional(), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    const { item_id, confirm, ...payload } = args;
    if (!confirm) return ok({ dry_run: true, item_id, payload, note: "作成直後の在庫は0です。" });
    const gate = writeGate(confirm); if (gate) return gate;
    return ok({ dry_run: false, result: await client.post(`/api/items/${item_id}/variations`, payload) });
  } catch (e) { return err(e); } });

  server.registerTool("update_variation", {
    title: "種類編集（要有効化）",
    description: "種類名・種類コード・JAN/GTINを変更します。指定項目だけ変更し、identifier/barcodeはnullでクリアできます。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1), variation_id: z.number().int().min(1),
      name: z.string().min(1).max(255).optional(),
      identifier: z.string().max(50).regex(idPat).nullable().optional(),
      barcode: z.string().max(50).regex(idPat).nullable().optional(), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    const { item_id, variation_id, confirm, ...payload } = args;
    if (Object.keys(payload).length === 0) return err(new Error("変更する項目を1つ以上指定してください。"));
    if (!confirm) return ok({ dry_run: true, item_id, variation_id, payload });
    const gate = writeGate(confirm); if (gate) return gate;
    return ok({ dry_run: false, result: await client.post(`/api/items/${item_id}/variations/${variation_id}`, payload) });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_variations", {
    title: "種類の並び替え（要有効化）",
    description: "その商品の全種類IDを表示順に並べて指定します（全置換、部分指定・重複不可）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1),
      variation_ids: z.array(z.number().int().min(0)).min(1).max(1000), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    if (new Set(args.variation_ids).size !== args.variation_ids.length) return err(new Error("variation_idsに重複があります。"));
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, variation_ids: args.variation_ids });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const result = await client.put(`/api/items/${args.item_id}/variations`, { variation_ids: args.variation_ids });
    return ok({ dry_run: false, result: result ?? { reordered: true } });
  } catch (e) { return err(e); } });

  server.registerTool("create_upload_url", {
    title: "画像アップロード先発行（要有効化）",
    description: "商品画像用にアップロード先とfile_idを発行します。発行後、upload_urlへupload_fields全項目＋fileをmultipart/form-dataで送信し、add_item_imageへfile_idを渡してください。upload_url/upload_fieldsは期限付きの送信先情報のため共有しないでください。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: files.write。",
    inputSchema: { content_type: z.enum(["image/gif", "image/jpeg", "image/png"]), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    const payload = { purpose: "item_image", content_type: args.content_type };
    if (!args.confirm) return ok({ dry_run: true, payload, note: "発行だけではアップロード完了しません。" });
    const gate = writeGate(args.confirm); if (gate) return gate;
    return ok({ dry_run: false, result: await client.post("/api/files", payload) });
  } catch (e) { return err(e); } });

  server.registerTool("add_item_image", {
    title: "商品画像追加（要有効化）",
    description: "アップロード済みfile_idで商品画像を末尾に追加します（最大20枚）。手順はcreate_upload_url→ファイル送信→本ツールです。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1), file_id: z.string().min(1).max(1024), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, file_id_length: args.file_id.length });
    const gate = writeGate(args.confirm); if (gate) return gate;
    return ok({ dry_run: false, result: await client.post(`/api/items/${args.item_id}/images`, { file_id: args.file_id }) });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_item_images", {
    title: "商品画像の並び替え（要有効化）",
    description: "その商品の全画像IDを表示順に並べて指定します（1〜20件、全置換、部分指定・重複不可）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1),
      image_ids: z.array(z.number().int().min(0)).min(1).max(20), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    if (new Set(args.image_ids).size !== args.image_ids.length) return err(new Error("image_idsに重複があります。"));
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, image_ids: args.image_ids });
    const gate = writeGate(args.confirm); if (gate) return gate;
    return ok({ dry_run: false, result: await client.put(`/api/items/${args.item_id}/images`, { image_ids: args.image_ids }) });
  } catch (e) { return err(e); } });

  server.registerTool("update_category", {
    title: "カテゴリ編集（要有効化）",
    description: "カテゴリの表示名を変更します。上位カテゴリ・並び順は変更できません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
    inputSchema: { category_id: z.number().int().min(1), name: z.string().min(1).max(30), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    if (!args.confirm) return ok({ dry_run: true, category_id: args.category_id, payload: { name: args.name } });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const result = await client.post(`/api/item_categories/${args.category_id}`, { name: args.name });
    return ok({ dry_run: false, result: result ?? { updated: true } });
  } catch (e) { return err(e); } });

  server.registerTool("add_item_to_category", {
    title: "カテゴリに商品を追加（要有効化）",
    description: "カテゴリに商品を1件追加します。既に登録済みでも成功します。外す操作は未公開です。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { category_id: z.number().int().min(1), item_id: z.number().int().min(1), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    if (!args.confirm) return ok({ dry_run: true, category_id: args.category_id, item_id: args.item_id });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const result = await client.put(`/api/item_categories/${args.category_id}/items/${args.item_id}`);
    return ok({ dry_run: false, result: result ?? { added: true } });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_item", {
    title: "商品の並び順変更（要有効化）",
    description: "商品を一覧の先頭/末尾、または基準商品の直前/直後へ移動します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1), move_to: z.enum(["first", "last", "before", "after"]),
      neighbor_item_id: z.number().int().min(0).max(2147483647).optional(), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    const relative = args.move_to === "before" || args.move_to === "after";
    if (relative && args.neighbor_item_id === undefined) return err(new Error("before/afterではneighbor_item_idが必須です。"));
    if (relative && args.neighbor_item_id === args.item_id) return err(new Error("移動する商品自身は基準にできません。"));
    const payload = relative ? { move_to: args.move_to, neighbor_item_id: args.neighbor_item_id } : { move_to: args.move_to };
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, payload });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const result = await client.put(`/api/items/${args.item_id}/list_order`, payload);
    return ok({ dry_run: false, result: result ?? { reordered: true } });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_category", {
    title: "カテゴリの並び順変更（要有効化）",
    description: "カテゴリを同じ階層の先頭/末尾、または基準カテゴリの直前/直後へ移動します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
    inputSchema: { category_id: z.number().int().min(1), move_to: z.enum(["first", "last", "before", "after"]),
      neighbor_category_id: z.number().int().min(0).max(2147483647).optional(), confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    const relative = args.move_to === "before" || args.move_to === "after";
    if (relative && args.neighbor_category_id === undefined) return err(new Error("before/afterではneighbor_category_idが必須です。"));
    if (relative && args.neighbor_category_id === args.category_id) return err(new Error("移動するカテゴリ自身は基準にできません。"));
    const payload = relative ? { move_to: args.move_to, neighbor_category_id: args.neighbor_category_id } : { move_to: args.move_to };
    if (!args.confirm) return ok({ dry_run: true, category_id: args.category_id, payload });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const result = await client.put(`/api/item_categories/${args.category_id}/list_order`, payload);
    return ok({ dry_run: false, result: result ?? { reordered: true } });
  } catch (e) { return err(e); } });

  server.registerTool("bulk_update_stock", {
    title: "在庫一括設定（要有効化）",
    description: "複数商品・種類の在庫をまとめて絶対値設定します（最大50件、1件ずつ順に実行し成否を個別に返します）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { entries: z.array(z.object({
        item_id: z.number().int().min(1), count: z.number().int().min(0).max(100000),
        variation_id: z.number().int().min(0).optional() })).min(1).max(50),
      confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    if (!args.confirm) return ok({ dry_run: true, count: args.entries.length, entries: args.entries });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const results = [];
    for (const e of args.entries) {
      try {
        const payload = { count: e.count, ...(e.variation_id !== undefined ? { variation_id: e.variation_id } : {}) };
        results.push({ ...e, ok: true, result: await client.put(`/api/items/${e.item_id}/stock`, payload) });
      } catch (ex) { results.push({ ...e, ok: false, error: ex instanceof Error ? ex.message : String(ex) }); }
    }
    return ok({ dry_run: false, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results });
  } catch (e) { return err(e); } });

  server.registerTool("bulk_create_item_drafts", {
    title: "商品下書き一括作成（非公開固定・要有効化）",
    description: "複数の商品下書きを非公開固定でまとめて作成します（最大20件、1件ずつ順に実行し成否を個別に返します）。公開はできません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.create。",
    inputSchema: { items: z.array(z.object({
        name: z.string().min(1).max(255), price: z.number().int().min(0).max(100000000),
        stock: z.number().int().min(0).max(1000000).optional(),
        detail: z.string().max(100000).optional(), identifier: z.string().max(255).optional() })).min(1).max(20),
      confirm: z.boolean().optional() },
    annotations: writeAnn,
  }, async (args) => { try {
    const payloads = args.items.map((i) => ({ name: i.name, price: i.price, stock: i.stock ?? 0,
      ...(i.detail !== undefined ? { detail: i.detail } : {}),
      ...(i.identifier !== undefined ? { identifier: i.identifier } : {}), visible: false }));
    if (!args.confirm) return ok({ dry_run: true, count: payloads.length, payloads, note: "全て非公開で作成されます。" });
    const gate = writeGate(args.confirm); if (gate) return gate;
    const results = [];
    for (const payload of payloads) {
      try { results.push({ name: payload.name, ok: true, item: compactValue(await client.post("/api/items", payload)) }); }
      catch (ex) { results.push({ name: payload.name, ok: false, error: ex instanceof Error ? ex.message : String(ex) }); }
    }
    return ok({ dry_run: false, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results });
  } catch (e) { return err(e); } });

  server.registerPrompt("daily_sales_report", { description: "今日の売上・未発送をまとめる" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "sales_summaryで直近7日の売上を集計し、未発送注文があれば一覧で教えてください。" } }],
  }));
  server.registerPrompt("shop_improvement", { description: "ショップ改善提案を受ける" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "shop_insightsで改善点を洗い出し、優先順位つきで提案してください。" } }],
  }));
  server.registerPrompt("undispatched_check", { description: "未発送を古い順に確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "notify_undispatchedをdry_run=trueで実行し、滞留している未発送を古い順に教えてください。" } }],
  }));
  server.registerPrompt("pricing_help", { description: "価格設定の相談" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "suggest_priceで原価と目標利益率から価格候補を出し、競合価格との位置づけも説明してください。" } }],
  }));
  server.registerPrompt("copy_help", { description: "商品説明の改善相談" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "suggest_item_copyでタイトル候補と説明文下書きを作り、不足情報を指摘してください。" } }],
  }));
  server.registerPrompt("monthly_report", { description: "月次レポートを作る" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "sales_reportで今月のMarkdownレポートを作り、campaign_reportとseasonal_forecastで補足してください。" } }],
  }));
  server.registerPrompt("best_sellers_check", { description: "売れ筋と死に筋を確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "best_sellersで売れ筋ランキングと死に筋候補を確認し、補充・告知の優先順位を提案してください。" } }],
  }));
  server.registerPrompt("low_stock_alert", { description: "在庫僅少・売り切れを確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "low_stock_itemsで在庫5以下の商品を確認し、補充優先順位を提案してください。" } }],
  }));

  return server;
}
