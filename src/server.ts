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
import { summarizeSales, findLowStock, analyzeShop, type OrderSummaryLike, type ItemLike } from "./analysis.js";
import { compactValue } from "./compact.js";

export const SERVER_NAME = "base-mcp-jp";
export const SERVER_VERSION = "0.2.0";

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

export function createServer(client: BaseClient): McpServer {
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
    description: "在庫僅少・売り切れをSlackまたはDiscordのWebhookへ通知します。環境変数BASE_MCP_WEBHOOK_URLが必要です。",
    inputSchema: { threshold: z.number().int().min(0).max(1000).optional() },
    annotations: { readOnlyHint: false },
  }, async (args) => {
    try {
      const url = process.env.BASE_MCP_WEBHOOK_URL;
      if (!url) return err(new Error("BASE_MCP_WEBHOOK_URLが未設定です。Slack/DiscordのIncoming Webhook URLを設定してください。"));
      const items = await client.get<ItemLike[]>("/api/items", { limit: 100, offset: 0 });
      const low = findLowStock(items, args.threshold ?? 5);
      const text = low.length ? `在庫アラート: ${low.length}件\n` + low.map((e)=>`- ${e.item_name} 在庫${e.stock}`).join("\n") : "在庫アラート: 対象なし";
      const isDiscord = url.includes("discord.com");
      const res = await fetch(url, { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(isDiscord ? {content:text} : {text}) });
      if (!res.ok) return err(new Error(`Webhook送信失敗: HTTP ${res.status}`));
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

  server.registerPrompt("daily_sales_report", { description: "今日の売上・未発送をまとめる" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "sales_summaryで直近7日の売上を集計し、未発送注文があれば一覧で教えてください。" } }],
  }));
  server.registerPrompt("shop_improvement", { description: "ショップ改善提案を受ける" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "shop_insightsで改善点を洗い出し、優先順位つきで提案してください。" } }],
  }));
  server.registerPrompt("low_stock_alert", { description: "在庫僅少・売り切れを確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "low_stock_itemsで在庫5以下の商品を確認し、補充優先順位を提案してください。" } }],
  }));

  return server;
}
