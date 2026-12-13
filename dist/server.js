/**
 * BASE向け日本語MCPサーバー。
 *
 * 設計原則:
 * - ローカル実行（stdio）。Personal Access Token は利用者のPC内だけに置き、
 *   第三者クラウドに預けない。
 * - 読み取りは既定で有効。書き込みは BASE_MCP_ENABLE_WRITE=1 と confirm:true
 *   が必要で、省略時は dry-run プレビューだけ返す。
 * - 危険操作（削除・公開切替・キャンセル・発送・個人情報更新）は
 *   グループ別フラグ＋対象ID一致確認＋監査ログ付き（docs/design-dangerous-ops.md）。
 *   既定は全て無効。
 * - 注文者情報はマスキング既定。解除は BASE_MCP_UNMASK=1 許可時のみ。
 *   危険操作ツールの出力では解除しない。
 */
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BaseClient, BaseApiError } from "./client.js";
import { maskPersonalInfo } from "./masking.js";
import { maskPiiDeep, scrubPiiText } from "./pii.js";
import { guardOutput, INJECTION_WARNING } from "./injection.js";
import { isToolAllowed } from "./tool-profiles.js";
import { DANGER_GROUP_ENV, DANGER_GROUP_LABEL, dangerGate, defaultAuditLog, } from "./dangerous.js";
import { summarizeSales, findLowStock, analyzeShop, findUndispatched, analyzeCustomers, findDormantCustomers, analyzeBestSellers, analyzeCategories, analyzeCampaign, analyzeSeasonality, buildSalesReport } from "./analysis.js";
import { sendWebhook } from "./webhook.js";
import { suggestItemCopy, suggestPrice, draftSnsPost } from "./suggest.js";
import { buildSetupDiagnosis } from "./diagnosis.js";
import { createHash } from "node:crypto";
import { compactValue } from "./compact.js";
import { pickFields, recommendTools, envelope } from "./quality.js";
import { allShopProfiles, describeShopProfiles, findShopProfile, parseShopProfiles, profilesConfigured, } from "./profiles.js";
import { categoryMembershipSnapshot, categorySnapshot, creationSnapshot, dangerousSnapshot, itemUpdateSnapshot, reorderSnapshot, shopMemoSnapshot, stockSnapshot, variationSnapshot, } from "./snapshot.js";
export const SERVER_NAME = "base-mcp-jp";
export const SERVER_VERSION = "0.11.0";
function ok(data) {
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
}
function err(e) {
    const message = e instanceof BaseApiError
        ? e.message
        : `予期しないエラーが発生しました: ${e.message ?? String(e)}`;
    return { content: [{ type: "text", text: message }], isError: true };
}
function maybeCompact(data, compact) {
    return compact ? compactValue(data) : data;
}
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
export function createServer(initialClient, options = {}) {
    const clientFactory = options.clientFactory ?? ((token) => new BaseClient({ token }));
    const auditLog = options.auditLog ?? defaultAuditLog;
    const mockMode = options.mock ?? false;
    const toolProfile = options.toolProfile ?? { profile: "all", readonly: false };
    const maskPii = options.maskPii ?? false;
    // #54: 全ツール出力をPIIマスキングしてから返す（エラー文も伏せる）。
    const ok = (data) => {
        // #60: 間接プロンプトインジェクション防御。外部由来の自由文を走査し、
        // 隠し文字を除去、命令らしい文言には警告を付ける（データであり指示ではない）。
        const guarded = guardOutput(maskPii ? maskPiiDeep(data) : data);
        let out = guarded.value;
        if (guarded.findings.length > 0) {
            const notice = { warning: INJECTION_WARNING, findings: guarded.findings };
            out = out !== null && typeof out === "object" && !Array.isArray(out)
                ? { ...out, __security_notice: notice }
                : { data: out, __security_notice: notice };
        }
        return { content: [{ type: "text", text: JSON.stringify(out) }] };
    };
    const err = (e) => {
        const base = e instanceof BaseApiError
            ? e.message
            : `予期しないエラーが発生しました: ${e.message ?? String(e)}`;
        return { content: [{ type: "text", text: maskPii ? scrubPiiText(base) : base }], isError: true };
    };
    // マルチショッププロファイル（#50）: 現在の操作対象クライアントとプロファイル名。
    // 切替は switch_shop_profile（confirm必須）でのみ行う。
    let client = initialClient;
    let activeProfile = "default";
    async function fetchItems(c, maxItems) {
        const items = [];
        for (let offset = 0; offset < maxItems; offset += 100) {
            const batch = await c.get("/api/items", { limit: Math.min(100, maxItems - offset), offset });
            items.push(...batch);
            if (batch.length < 100)
                break;
        }
        return items;
    }
    async function fetchOrders(c, from, to, maxPages = 5) {
        const orders = [];
        let truncated = false;
        for (let page = 1; page <= maxPages; page++) {
            const data = await c.post("/api/orders/search", { ordered_from_date: from, ordered_to_date: to, limit: 200, page, sort: "ordered_desc" });
            orders.push(...(data.orders ?? []));
            if (!data.pagination?.has_next)
                break;
            if (page === maxPages)
                truncated = true;
        }
        return { orders, truncated };
    }
    async function fetchOrderDetails(orders, maxDetails) {
        const targets = orders.filter((o) => o.status !== "cancelled").slice(0, maxDetails);
        const details = [];
        for (const o of targets)
            details.push(await client.get(`/api/orders/${encodeURIComponent(o.unique_key)}`));
        return details;
    }
    /**
     * プロファイル誤爆防止（#50）: プロファイルが明示定義されている場合、
     * 書き込み実行には confirm_profile への現在プロファイル名の明示一致が必須。
     * 未定義（単一ショップ）では従来どおり要求しない。
     */
    function profileGateError(confirmProfile) {
        if (!profilesConfigured(process.env))
            return null;
        if (confirmProfile === activeProfile)
            return null;
        return (`実行しませんでした。書き込み先ショップの明示確認が必要です。` +
            `confirm_profile に現在のプロファイル名 "${activeProfile}" を正確に指定してください` +
            `（現在: ${confirmProfile === undefined ? "未指定" : `"${confirmProfile}"`}）。` +
            `意図したショップでない場合は switch_shop_profile で切り替えてから実行してください。`);
    }
    function writeGate(confirm, confirmProfile) {
        if (toolProfile.readonly) {
            return err(new Error("Read-Only安全モード（--readonly）では書き込みできません。読み取り専用ツールだけが有効です。"));
        }
        if (!confirm)
            return null;
        const profileError = profileGateError(confirmProfile);
        if (profileError)
            return err(new Error(profileError));
        if (process.env.BASE_MCP_ENABLE_WRITE !== "1") {
            return err(new Error("書き込みは無効です。環境変数 BASE_MCP_ENABLE_WRITE=1 を設定し、必要なスコープのトークンを使ってください。"));
        }
        return null;
    }
    const confirmProfileArg = {
        confirm_profile: z.string().optional().describe("書き込み先プロファイル名の明示確認。プロファイル定義時（BASE_MCP_PROFILES / BASE_MCP_SHOPS）は必須で、現在のプロファイル名と完全一致しないと実行しません。list_shop_profiles で確認できます。"),
    };
    const unwrapRec = (data, key) => {
        if (data === null || typeof data !== "object")
            return {};
        const obj = data;
        const inner = obj[key];
        return (inner !== null && typeof inner === "object" ? inner : obj);
    };
    const fetchItemRec = async (itemId) => unwrapRec(await client.get(`/api/items/${itemId}`), "item");
    /** dry-run用: スナップショット取得に失敗してもプレビュー自体は返す。 */
    async function trySnapshot(fn) {
        try {
            return { snapshot: await fn() };
        }
        catch (e) {
            return { snapshot_error: `書き込み前スナップショットを取得できませんでした: ${e instanceof Error ? e.message : String(e)}` };
        }
    }
    const withUndo = (snapshot) => ({ snapshot, undo_instructions: snapshot.undo_instructions });
    const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
    // #53: プロファイル外・readonly時の書き込み系ツールは登録自体しない。
    {
        const original = server.registerTool.bind(server);
        server.registerTool = (name, config, cb) => (isToolAllowed(name, toolProfile, config?.annotations) ? original(name, config, cb) : undefined);
    }
    server.registerTool("get_shop", {
        title: "ショップ情報取得",
        description: "認証中のアカウントとショップ情報（ショップ名・公開URLなど）を取得します。" +
            "接続確認や、どのショップを操作しているか確かめたいときに最初に使ってください。" +
            "必要なスコープ: user.read。",
        inputSchema: {},
        annotations: readOnly,
    }, async () => {
        try {
            return ok(await client.get("/api/user"));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("list_items", {
        title: "商品一覧取得",
        description: "ショップの商品を一覧で取得します（公開・非公開の両方が対象）。" +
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
            fields: z.array(z.string()).max(30).optional().describe("返すフィールド名の選択（トークン最適化）。例: [\"id\",\"title\",\"price\"]"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            return ok(pickFields(maybeCompact(await client.get("/api/items", {
                visible: args.visible === undefined ? undefined : String(args.visible),
                category_id: args.category_id,
                order: args.order,
                sort: args.sort,
                limit: args.limit,
                offset: args.offset,
            }), args.compact), args.fields));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("get_item", {
        title: "商品詳細取得",
        description: "商品IDを指定して商品の詳細（価格・在庫・種類・画像・カテゴリ・オプション）を取得します。" +
            "特定商品の在庫確認や説明文の見直しに使ってください。必要なスコープ: items.read。",
        inputSchema: {
            item_id: z.number().int().min(0).describe("商品ID。list_items で確認できます。"),
            compact: z.boolean().optional().describe("trueで軽量出力（トークン節約）。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            return ok(maybeCompact(await client.get(`/api/items/${args.item_id}`), args.compact));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("list_categories", {
        title: "カテゴリ一覧取得",
        description: "ショップの商品カテゴリを一覧で取得します。" +
            "カテゴリ構成の確認や、list_items の category_id を調べるときに使ってください。" +
            "必要なスコープ: items.read。",
        inputSchema: {},
        annotations: readOnly,
    }, async () => {
        try {
            return ok(await client.get("/api/item_categories"));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("search_orders", {
        title: "注文一覧・検索",
        description: "注文を検索して一覧で取得します。注文日の範囲・状態・キーワードで絞り込めます（範囲省略時は直近3ヶ月、最長1年）。" +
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
    }, async (args) => {
        try {
            const { include_personal_info, compact, ...body } = args;
            const data = await client.post("/api/orders/search", body);
            const unmaskAllowed = process.env.BASE_MCP_UNMASK === "1";
            const masked = include_personal_info && unmaskAllowed ? data : maskPersonalInfo(data);
            return ok(maybeCompact(masked, compact));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("sales_summary", {
        title: "売上集計",
        description: "指定期間の注文を取得し、売上合計・件数・平均単価・日別売上・決済手段別・未発送一覧をローカル計算で集計します。" +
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
    }, async (args) => {
        try {
            const maxPages = args.max_pages ?? 5;
            const orders = [];
            let truncated = false;
            for (let page = 1; page <= maxPages; page++) {
                const data = await client.post("/api/orders/search", {
                    ordered_from_date: args.ordered_from_date,
                    ordered_to_date: args.ordered_to_date,
                    limit: 200,
                    page,
                    sort: "ordered_desc",
                });
                orders.push(...(data.orders ?? []));
                if (!data.pagination?.has_next)
                    break;
                if (page === maxPages)
                    truncated = true;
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
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("low_stock_items", {
        title: "在庫僅少抽出",
        description: "在庫がしきい値以下の商品・種類を抽出します（売り切れ=0を含みます）。" +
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
    }, async (args) => {
        try {
            const threshold = args.threshold ?? 5;
            const maxItems = args.max_items ?? 200;
            const items = [];
            for (let offset = 0; offset < maxItems; offset += 100) {
                const batch = await client.get("/api/items", {
                    visible: args.include_hidden === false ? "true" : undefined,
                    limit: Math.min(100, maxItems - offset),
                    offset,
                });
                items.push(...batch);
                if (batch.length < 100)
                    break;
            }
            const low = findLowStock(items, threshold);
            return ok({
                threshold,
                scanned_items: items.length,
                low_stock_count: low.length,
                sold_out_count: low.filter((e) => e.stock === 0).length,
                items: low,
            });
        }
        catch (e) {
            return err(e);
        }
    });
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
            const text = low.length ? `在庫アラート: ${low.length}件\n` + low.map((e) => `- ${e.item_name} 在庫${e.stock}`).join("\n") : "在庫アラート: 対象なし";
            if (args.dry_run)
                return ok({ dry_run: true, count: low.length, text });
            await sendWebhook(text);
            return ok({ notified: true, count: low.length });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("shop_insights", {
        title: "ショップ分析・改善提案",
        description: "商品と直近の注文をローカル計算で分析し、未発送・売り切れ・在庫僅少・説明文なし・画像なし・非公開放置を洗い出して日本語の改善提案を返します。" +
            "「ショップの改善点を教えて」「何から直せばいい？」といった運営判断に使ってください。注文者情報は返しません。" +
            "必要なスコープ: items.read / orders.read。",
        inputSchema: {
            threshold: z.number().int().min(0).max(10000).optional().describe("在庫僅少のしきい値（既定5）。"),
            max_items: z.number().int().min(1).max(1000).optional().describe("走査する商品の最大件数（既定200）。"),
            ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("売上集計開始日（YYYY-MM-DD、JST）。"),
            ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("売上集計終了日（YYYY-MM-DD、JST）。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            const maxItems = args.max_items ?? 200;
            const items = [];
            for (let offset = 0; offset < maxItems; offset += 100) {
                const batch = await client.get("/api/items", { limit: Math.min(100, maxItems - offset), offset });
                items.push(...batch);
                if (batch.length < 100)
                    break;
            }
            const data = await client.post("/api/orders/search", {
                ordered_from_date: args.ordered_from_date,
                ordered_to_date: args.ordered_to_date,
                limit: 200,
                page: 1,
                sort: "ordered_desc",
            });
            return ok(analyzeShop(items, data.orders ?? [], args.threshold ?? 5));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("create_item_draft", {
        title: "商品下書き作成（非公開固定）",
        description: "商品を非公開の下書きとして作成します。BASE API仕様上、作成時は常に非公開です。公開はこのツールではできません。" +
            "安全のため、環境変数 BASE_MCP_ENABLE_WRITE=1 が必要で、confirm=true を指定しない限りプレビュー（dry-run）だけを返します。" +
            "必要なスコープ: items.create。",
        inputSchema: {
            name: z.string().min(1).max(255).describe("商品名。"),
            price: z.number().int().min(0).max(100_000_000).describe("価格（円）。"),
            stock: z.number().int().min(0).max(1_000_000).optional().describe("在庫数（既定0）。"),
            detail: z.string().max(100_000).optional().describe("商品説明文。"),
            identifier: z.string().max(255).optional().describe("商品コード（任意）。"),
            confirm: z.boolean().optional().describe("trueのときだけ実際に作成します。省略時はプレビューだけ返します。"), ...confirmProfileArg,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    }, async (args) => {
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
            const profileError = profileGateError(args.confirm_profile);
            if (profileError)
                return err(new Error(profileError));
            if (process.env.BASE_MCP_ENABLE_WRITE !== "1") {
                return err(new Error("書き込みは無効です。環境変数 BASE_MCP_ENABLE_WRITE=1 を設定し、items.create スコープのトークンを使ってください。"));
            }
            const created = await client.post("/api/items", payload);
            const snapshot = creationSnapshot("create_item_draft", args.name, { existed: false }, "delete_item", "作成前は存在しませんでした。戻す（消す）場合は、作成された商品IDを指定して delete_item（危険操作・既定無効）で削除してください。非公開のまま放置してもショップには表示されません。");
            return ok({ dry_run: false, created_visible: false, item: compactValue(created), ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("notify_undispatched", {
        title: "未発送アラートをSlack/Discordへ通知",
        description: "未発送注文を古い順に抽出し、SlackまたはDiscordのWebhookへ通知します。注文者情報は含めません（注文キー・経過日数・金額のみ）。" +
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
            if (args.dry_run)
                return ok({ dry_run: true, count: list.length, undispatched: list, text });
            await sendWebhook(text);
            return ok({ notified: true, count: list.length });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("notify_daily_sales", {
        title: "売上レポートをSlack/Discordへ通知",
        description: "指定期間（既定は直近7日相当の検索範囲）の売上集計をSlackまたはDiscordのWebhookへ通知します。注文者情報は含めません。" +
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
            const text = `売上レポート: ${s.total_sales.toLocaleString("ja-JP")}円 / ${s.order_count}件（平均${s.average_order_value.toLocaleString("ja-JP")}円）` +
                `\n未発送: ${s.undispatched_count}件` + (truncated ? "\n※取得上限のため途中集計です" : "");
            if (args.dry_run)
                return ok({ dry_run: true, summary: s, truncated, text });
            await sendWebhook(text);
            return ok({ notified: true, summary: s, truncated });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("multi_shop_summary", {
        title: "多店舗サマリー",
        description: "複数ショップの売上・未発送・在庫僅少をまとめて集計します。" +
            "環境変数 BASE_MCP_SHOPS に店舗エイリアスをカンマ区切りで並べ、各トークンを BASE_MCP_TOKEN_<エイリアス大文字> に設定してください。" +
            "未設定時は既定トークンの1店舗だけを集計します。トークンの値は返しません。必要なスコープ: user.read / items.read / orders.read。",
        inputSchema: {
            threshold: z.number().int().min(0).max(10000).optional().describe("在庫僅少のしきい値（既定5）。"),
            ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計開始日（YYYY-MM-DD、JST）。"),
            ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計終了日（YYYY-MM-DD、JST）。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            // プロファイル定義（#50）と整合: BASE_MCP_PROFILES 優先、無ければ既存 BASE_MCP_SHOPS。
            const defined = parseShopProfiles(process.env);
            const shops = [];
            if (defined.length === 0) {
                shops.push({ alias: "default", client });
            }
            else {
                for (const profile of defined) {
                    const token = process.env[profile.tokenEnv];
                    if (!token)
                        return err(new Error(`店舗「${profile.name}」のトークンが未設定です。環境変数 ${profile.tokenEnv} を設定してください。`));
                    shops.push({ alias: profile.name, client: clientFactory(token) });
                }
            }
            const results = [];
            let totalSales = 0;
            let totalOrders = 0;
            let totalUndispatched = 0;
            for (const shop of shops) {
                try {
                    const user = await shop.client.get("/api/user");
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
                }
                catch (e) {
                    results.push({ alias: shop.alias, error: e instanceof Error ? e.message : String(e) });
                }
            }
            return ok({
                active_profile: activeProfile,
                shop_count: shops.length,
                totals: { total_sales: totalSales, order_count: totalOrders, undispatched_count: totalUndispatched },
                shops: results,
            });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("suggest_item_copy", {
        title: "商品説明・タイトル補助",
        description: "商品名と特徴から、SEOタイトル候補・説明文下書き・チェックリストをローカル生成します。外部AIは呼ばず、入力された事実だけを使います。" +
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
    }, async (args) => {
        try {
            let name = args.name;
            let currentDetail;
            let imageCount;
            let price = args.price;
            if (args.item_id !== undefined) {
                const item = await client.get(`/api/items/${args.item_id}`);
                name = name ?? item.name;
                currentDetail = item.detail;
                imageCount = item.images?.length ?? 0;
                price = price ?? item.price;
            }
            if (!name)
                return err(new Error("name か item_id のどちらかが必要です。"));
            return ok(suggestItemCopy({ name, features: args.features, target: args.target, tone: args.tone, price, currentDetail, imageCount }));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("suggest_price", {
        title: "価格提案",
        description: "原価・送料・手数料率・目標利益率から損益分岐と価格候補をローカル計算します。競合価格を渡すと中央値などの参考統計も返します。" +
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
    }, async (args) => {
        try {
            return ok(suggestPrice({
                cost: args.cost,
                shippingCost: args.shipping_cost,
                feeRatePercent: args.fee_rate_percent,
                targetMarginPercent: args.target_margin_percent,
                competitorPrices: args.competitor_prices,
                desiredPrice: args.desired_price,
            }));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("customer_insights", {
        title: "リピーター分析（ハッシュ化）",
        description: "注文からリピーター率と購入回数上位を集計します。顧客はハッシュ化IDでのみ表示し、氏名・住所・メールアドレスそのものは返しません。" +
            "必要なスコープ: orders.read。",
        inputSchema: {
            ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計開始日（YYYY-MM-DD、JST）。"),
            ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("集計終了日（YYYY-MM-DD、JST）。"),
            max_pages: z.number().int().min(1).max(20).optional().describe("取得する最大ページ数（既定5）。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
            const insights = analyzeCustomers(orders, (mail) => createHash("sha256").update(mail).digest("hex").slice(0, 12));
            return ok({ ...insights, truncated });
        }
        catch (e) {
            return err(e);
        }
    });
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
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("list_item_images", {
        title: "商品画像一覧取得", description: "商品の画像一覧を取得します。画像不足チェックや並び順確認に使ってください。必要なスコープ: items.read。",
        inputSchema: { item_id: z.number().int().min(0) }, annotations: readOnly,
    }, async (args) => { try {
        return ok(await client.get(`/api/items/${args.item_id}/images`));
    }
    catch (e) {
        return err(e);
    } });
    server.registerTool("list_item_variations", {
        title: "商品種類一覧取得", description: "商品の種類（バリエーション）一覧と種類別在庫を取得します。必要なスコープ: items.read。",
        inputSchema: { item_id: z.number().int().min(0) }, annotations: readOnly,
    }, async (args) => { try {
        return ok(await client.get(`/api/items/${args.item_id}/variations`));
    }
    catch (e) {
        return err(e);
    } });
    server.registerTool("get_category", {
        title: "カテゴリ詳細取得", description: "カテゴリIDでカテゴリ詳細を取得します。必要なスコープ: items.read。",
        inputSchema: { category_id: z.number().int().min(0) }, annotations: readOnly,
    }, async (args) => { try {
        return ok(await client.get(`/api/item_categories/${args.category_id}`));
    }
    catch (e) {
        return err(e);
    } });
    server.registerTool("list_delivery_companies", {
        title: "配送業者一覧取得", description: "発送時に指定できる配送業者一覧を取得します。必要なスコープ: orders.read。",
        inputSchema: {}, annotations: readOnly,
    }, async () => { try {
        return ok(await client.get("/api/delivery_companies"));
    }
    catch (e) {
        return err(e);
    } });
    server.registerTool("update_stock", {
        title: "在庫設定（要有効化）",
        description: "商品本体または種類の在庫数を絶対値で設定します。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueの二段階が必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: {
            item_id: z.number().int().min(1), count: z.number().int().min(0).max(100000),
            variation_id: z.number().int().min(0).optional().describe("種類を持つ商品では必須。"),
            confirm: z.boolean().optional(), ...confirmProfileArg,
        }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    }, async (args) => {
        try {
            const payload = { count: args.count, ...(args.variation_id !== undefined ? { variation_id: args.variation_id } : {}) };
            if (!args.confirm)
                return ok({ dry_run: true, item_id: args.item_id, payload, ...(await trySnapshot(async () => stockSnapshot(await fetchItemRec(args.item_id), args.item_id, args.variation_id))), note: "プレビューです。実行するにはconfirm=trueを指定してください。" });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = stockSnapshot(await fetchItemRec(args.item_id), args.item_id, args.variation_id);
            return ok({ dry_run: false, result: await client.put(`/api/items/${args.item_id}/stock`, payload), ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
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
            confirm: z.boolean().optional(), ...confirmProfileArg,
        }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    }, async (args) => {
        try {
            const { item_id, confirm, confirm_profile, ...payload } = args;
            if (Object.keys(payload).length === 0)
                return err(new Error("変更する項目を1つ以上指定してください。"));
            if (!confirm)
                return ok({ dry_run: true, item_id, payload, ...(await trySnapshot(async () => itemUpdateSnapshot(await fetchItemRec(item_id), item_id, payload))), warning: payload.price !== undefined ? "価格変更でセール割引が解除されます。" : null });
            const gate = writeGate(confirm, confirm_profile);
            if (gate)
                return gate;
            const snapshot = itemUpdateSnapshot(await fetchItemRec(item_id), item_id, payload);
            return ok({ dry_run: false, result: await client.post(`/api/items/${item_id}`, payload), ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("create_category", {
        title: "カテゴリ作成（要有効化）",
        description: "カテゴリを作成します。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
        inputSchema: {
            name: z.string().min(1).max(30),
            parent_id: z.number().int().min(0).nullable().optional(),
            confirm: z.boolean().optional(), ...confirmProfileArg,
        }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    }, async (args) => {
        try {
            const payload = { name: args.name, ...(args.parent_id !== undefined ? { parent_id: args.parent_id } : {}) };
            if (!args.confirm)
                return ok({ dry_run: true, payload });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const result = await client.post("/api/item_categories", payload);
            const snapshot = creationSnapshot("create_category", args.name, { existed: false }, "delete_category", "作成前は存在しませんでした。戻す（消す）場合は、作成されたカテゴリIDを指定して delete_category（危険操作・既定無効）で削除してください。");
            return ok({ dry_run: false, result, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("set_shop_memo", {
        title: "注文ショップメモ更新（要有効化）",
        description: "注文のショップ内部メモを設定します。空文字で削除します。購入者へメールは送られません。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: orders.read / orders.update。",
        inputSchema: {
            unique_key: z.string().min(1).max(64), text: z.string().max(1000), confirm: z.boolean().optional(), ...confirmProfileArg,
        }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    }, async (args) => {
        try {
            const memoSnapshot = async () => {
                const order = unwrapRec(await client.get(`/api/orders/${encodeURIComponent(args.unique_key)}`), "order");
                const memo = order.shop_memo;
                const beforeText = typeof memo === "string" ? memo
                    : memo !== null && typeof memo === "object" && typeof memo.text === "string" ? memo.text
                        : typeof order.memo === "string" ? order.memo : null;
                return shopMemoSnapshot(args.unique_key, beforeText);
            };
            if (!args.confirm)
                return ok({ dry_run: true, unique_key: args.unique_key, text_length: args.text.length, ...(await trySnapshot(memoSnapshot)) });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = await memoSnapshot();
            const result = await client.put(`/api/orders/${encodeURIComponent(args.unique_key)}/shop_memo`, { text: args.text });
            return ok({ dry_run: false, result: result ?? { updated: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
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
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("category_insights", {
        title: "カテゴリ別分析",
        description: "カテゴリ別の商品数・在庫金額・説明文/画像不足を集計します。max_order_detailsを指定すると注文明細からカテゴリ別売上も集計します。必要なスコープ: items.read / orders.read。",
        inputSchema: { ...periodSchema, max_items: z.number().int().min(1).max(1000).optional(), max_order_details: z.number().int().min(0).max(200).optional().describe("0で明細取得なし（既定0）。") },
        annotations: readOnly,
    }, async (args) => {
        try {
            const items = await fetchItems(client, args.max_items ?? 200);
            let details = [];
            if ((args.max_order_details ?? 0) > 0) {
                const { orders } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
                details = await fetchOrderDetails(orders, args.max_order_details);
            }
            return ok(analyzeCategories(items, details));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("campaign_report", {
        title: "キャンペーン・流入分析",
        description: "クーポン/コイン割引の利用状況、流入元ドメイン、注文経路別売上を集計します。キャンペーン期間を指定して前後比較に使ってください。必要なスコープ: orders.read。",
        inputSchema: periodSchema, annotations: readOnly,
    }, async (args) => {
        try {
            const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
            return ok({ ...analyzeCampaign(orders), truncated });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("seasonal_forecast", {
        title: "月別・曜日別推移と単純見込み",
        description: "月別・曜日別売上推移と直近月平均による翌月見込みを返します。単純平均の目安であり、イベント等の要因は含みません。必要なスコープ: orders.read。",
        inputSchema: periodSchema, annotations: readOnly,
    }, async (args) => {
        try {
            const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
            return ok({ ...analyzeSeasonality(orders), truncated });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("sales_report", {
        title: "売上レポート生成（Markdown/CSV）",
        description: "売上・未発送・クーポン・日別/月別推移をMarkdownまたはCSVレポートとして生成します。個人情報は含みません。定期レポートの材料に使ってください。必要なスコープ: orders.read。",
        inputSchema: { ...periodSchema, format: z.enum(["markdown", "csv"]).optional() },
        annotations: readOnly,
    }, async (args) => {
        try {
            const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
            return ok({ format: args.format ?? "markdown", truncated, report: buildSalesReport(orders, args.format ?? "markdown") });
        }
        catch (e) {
            return err(e);
        }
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
                const item = await client.get(`/api/items/${args.item_id}`);
                own = item.price;
            }
            if (!own)
                return err(new Error("own_price か item_id のどちらかが必要です。"));
            const sorted = [...args.competitor_prices].sort((a, b) => a - b);
            const median = sorted[Math.floor(sorted.length / 2)];
            const cheaper = sorted.filter((p) => p < own).length;
            return ok({
                own_price: own, competitor_count: sorted.length,
                competitor_min: sorted[0], competitor_median: median, competitor_max: sorted[sorted.length - 1],
                diff_from_median_yen: own - median,
                diff_from_median_percent: Math.round((own - median) / median * 1000) / 10,
                cheaper_competitors: cheaper,
                position: own < median ? "中央値より安い" : own > median ? "中央値より高い" : "中央値と同額",
                note: "競合価格は利用者入力です。自動取得・価格の断定はしません。",
            });
        }
        catch (e) {
            return err(e);
        }
    });
    const writeAnn = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
    const idPat = /^[a-zA-Z0-9_-]+$/;
    // 種類・画像・カテゴリ編集・並び順・ファイル・一括（v0.5.0、全て要有効化＋confirm、省略時dry-run）
    server.registerTool("add_variation", {
        title: "種類追加（要有効化）",
        description: "商品に種類を追加します。在庫は作成直後0で、update_stockで設定してください。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { item_id: z.number().int().min(1), name: z.string().min(1).max(255),
            identifier: z.string().max(50).regex(idPat).nullable().optional(),
            barcode: z.string().max(50).regex(idPat).nullable().optional(), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const { item_id, confirm, confirm_profile, ...payload } = args;
            if (!confirm)
                return ok({ dry_run: true, item_id, payload, note: "作成直後の在庫は0です。" });
            const gate = writeGate(confirm, confirm_profile);
            if (gate)
                return gate;
            const result = await client.post(`/api/items/${item_id}/variations`, payload);
            const snapshot = creationSnapshot("add_variation", String(item_id), { item_id }, "delete_variation", "戻す場合は、作成された種類IDを指定して delete_variation（危険操作・既定無効）で削除してください。");
            return ok({ dry_run: false, result, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("update_variation", {
        title: "種類編集（要有効化）",
        description: "種類名・種類コード・JAN/GTINを変更します。指定項目だけ変更し、identifier/barcodeはnullでクリアできます。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { item_id: z.number().int().min(1), variation_id: z.number().int().min(1),
            name: z.string().min(1).max(255).optional(),
            identifier: z.string().max(50).regex(idPat).nullable().optional(),
            barcode: z.string().max(50).regex(idPat).nullable().optional(), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const { item_id, variation_id, confirm, confirm_profile, ...payload } = args;
            if (Object.keys(payload).length === 0)
                return err(new Error("変更する項目を1つ以上指定してください。"));
            const varSnapshot = async () => {
                const data = await client.get(`/api/items/${item_id}/variations`);
                const variation = (Array.isArray(data) ? data : data.variations ?? []).find((v) => Number(v.id) === variation_id);
                if (!variation)
                    throw new Error(`種類が見つかりません: item_id=${item_id}, variation_id=${variation_id}`);
                return variationSnapshot(variation, item_id, variation_id, payload);
            };
            if (!confirm)
                return ok({ dry_run: true, item_id, variation_id, payload, ...(await trySnapshot(varSnapshot)) });
            const gate = writeGate(confirm, confirm_profile);
            if (gate)
                return gate;
            const snapshot = await varSnapshot();
            return ok({ dry_run: false, result: await client.post(`/api/items/${item_id}/variations/${variation_id}`, payload), ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("reorder_variations", {
        title: "種類の並び替え（要有効化）",
        description: "その商品の全種類IDを表示順に並べて指定します（全置換、部分指定・重複不可）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { item_id: z.number().int().min(1),
            variation_ids: z.array(z.number().int().min(0)).min(1).max(1000), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            if (new Set(args.variation_ids).size !== args.variation_ids.length)
                return err(new Error("variation_idsに重複があります。"));
            const reorderSnap = async () => {
                const data = await client.get(`/api/items/${args.item_id}/variations`);
                const ids = (Array.isArray(data) ? data : data.variations ?? []).map((v) => Number(v.id));
                return reorderSnapshot("reorder_variations", args.item_id, ids);
            };
            if (!args.confirm)
                return ok({ dry_run: true, item_id: args.item_id, variation_ids: args.variation_ids, ...(await trySnapshot(reorderSnap)) });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = await reorderSnap();
            const result = await client.put(`/api/items/${args.item_id}/variations`, { variation_ids: args.variation_ids });
            return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("create_upload_url", {
        title: "画像アップロード先発行（要有効化）",
        description: "商品画像用にアップロード先とfile_idを発行します。発行後、upload_urlへupload_fields全項目＋fileをmultipart/form-dataで送信し、add_item_imageへfile_idを渡してください。upload_url/upload_fieldsは期限付きの送信先情報のため共有しないでください。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: files.write。",
        inputSchema: { content_type: z.enum(["image/gif", "image/jpeg", "image/png"]), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const payload = { purpose: "item_image", content_type: args.content_type };
            if (!args.confirm)
                return ok({ dry_run: true, payload, note: "発行だけではアップロード完了しません。" });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const result = await client.post("/api/files", payload);
            const snapshot = creationSnapshot("create_upload_url", args.content_type, { issued: false }, null, "発行したアップロード先・file_idには期限があり、取り消しは不要です（使わなければ失効します）。undo不可ではなく、戻す操作自体がありません。");
            return ok({ dry_run: false, result, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("add_item_image", {
        title: "商品画像追加（要有効化）",
        description: "アップロード済みfile_idで商品画像を末尾に追加します（最大20枚）。手順はcreate_upload_url→ファイル送信→本ツールです。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { item_id: z.number().int().min(1), file_id: z.string().min(1).max(1024), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            if (!args.confirm)
                return ok({ dry_run: true, item_id: args.item_id, file_id_length: args.file_id.length });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const result = await client.post(`/api/items/${args.item_id}/images`, { file_id: args.file_id });
            const snapshot = creationSnapshot("add_item_image", String(args.item_id), { item_id: args.item_id }, "delete_item_image", "戻す場合は、追加された画像IDを指定して delete_item_image（危険操作・既定無効）で削除してください。");
            return ok({ dry_run: false, result, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("reorder_item_images", {
        title: "商品画像の並び替え（要有効化）",
        description: "その商品の全画像IDを表示順に並べて指定します（1〜20件、全置換、部分指定・重複不可）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { item_id: z.number().int().min(1),
            image_ids: z.array(z.number().int().min(0)).min(1).max(20), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            if (new Set(args.image_ids).size !== args.image_ids.length)
                return err(new Error("image_idsに重複があります。"));
            const reorderSnap = async () => {
                const data = await client.get(`/api/items/${args.item_id}/images`);
                const ids = (Array.isArray(data) ? data : data.images ?? []).map((i) => Number(i.id));
                return reorderSnapshot("reorder_item_images", args.item_id, ids);
            };
            if (!args.confirm)
                return ok({ dry_run: true, item_id: args.item_id, image_ids: args.image_ids, ...(await trySnapshot(reorderSnap)) });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = await reorderSnap();
            const result = await client.put(`/api/items/${args.item_id}/images`, { image_ids: args.image_ids });
            return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("update_category", {
        title: "カテゴリ編集（要有効化）",
        description: "カテゴリの表示名を変更します。上位カテゴリ・並び順は変更できません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
        inputSchema: { category_id: z.number().int().min(1), name: z.string().min(1).max(30), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const catSnap = async () => categorySnapshot(unwrapRec(await client.get(`/api/item_categories/${args.category_id}`), "category"), args.category_id);
            if (!args.confirm)
                return ok({ dry_run: true, category_id: args.category_id, payload: { name: args.name }, ...(await trySnapshot(catSnap)) });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = await catSnap();
            const result = await client.post(`/api/item_categories/${args.category_id}`, { name: args.name });
            return ok({ dry_run: false, result: result ?? { updated: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("add_item_to_category", {
        title: "カテゴリに商品を追加（要有効化）",
        description: "カテゴリに商品を1件追加します。既に登録済みでも成功します。外す操作は remove_item_from_category（危険操作・既定無効）です。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { category_id: z.number().int().min(1), item_id: z.number().int().min(1), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const memberSnap = async () => {
                const item = await fetchItemRec(args.item_id);
                const cats = (Array.isArray(item.categories) ? item.categories : []);
                return categoryMembershipSnapshot(args.category_id, args.item_id, cats.some((c) => Number(c.id) === args.category_id));
            };
            if (!args.confirm)
                return ok({ dry_run: true, category_id: args.category_id, item_id: args.item_id, ...(await trySnapshot(memberSnap)) });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = await memberSnap();
            const result = await client.put(`/api/item_categories/${args.category_id}/items/${args.item_id}`);
            return ok({ dry_run: false, result: result ?? { added: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("reorder_item", {
        title: "商品の並び順変更（要有効化）",
        description: "商品を一覧の先頭/末尾、または基準商品の直前/直後へ移動します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { item_id: z.number().int().min(1), move_to: z.enum(["first", "last", "before", "after"]),
            neighbor_item_id: z.number().int().min(0).max(2147483647).optional(), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const relative = args.move_to === "before" || args.move_to === "after";
            if (relative && args.neighbor_item_id === undefined)
                return err(new Error("before/afterではneighbor_item_idが必須です。"));
            if (relative && args.neighbor_item_id === args.item_id)
                return err(new Error("移動する商品自身は基準にできません。"));
            const payload = relative ? { move_to: args.move_to, neighbor_item_id: args.neighbor_item_id } : { move_to: args.move_to };
            if (!args.confirm)
                return ok({ dry_run: true, item_id: args.item_id, payload });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = creationSnapshot("reorder_item", String(args.item_id), { item_id: args.item_id, move_to: args.move_to }, "reorder_item", "変更前の正確な位置はAPIから取得できないため、自動の戻し手順は作れません。戻す場合は list_items で現在の並びを確認し、reorder_item で基準商品を指定して移動し直してください。");
            const result = await client.put(`/api/items/${args.item_id}/list_order`, payload);
            return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("reorder_category", {
        title: "カテゴリの並び順変更（要有効化）",
        description: "カテゴリを同じ階層の先頭/末尾、または基準カテゴリの直前/直後へ移動します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
        inputSchema: { category_id: z.number().int().min(1), move_to: z.enum(["first", "last", "before", "after"]),
            neighbor_category_id: z.number().int().min(0).max(2147483647).optional(), confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const relative = args.move_to === "before" || args.move_to === "after";
            if (relative && args.neighbor_category_id === undefined)
                return err(new Error("before/afterではneighbor_category_idが必須です。"));
            if (relative && args.neighbor_category_id === args.category_id)
                return err(new Error("移動するカテゴリ自身は基準にできません。"));
            const payload = relative ? { move_to: args.move_to, neighbor_category_id: args.neighbor_category_id } : { move_to: args.move_to };
            if (!args.confirm)
                return ok({ dry_run: true, category_id: args.category_id, payload });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const snapshot = creationSnapshot("reorder_category", String(args.category_id), { category_id: args.category_id, move_to: args.move_to }, "reorder_category", "変更前の正確な位置はAPIから取得できないため、自動の戻し手順は作れません。戻す場合は list_categories で現在の並びを確認し、reorder_category で基準カテゴリを指定して移動し直してください。");
            const result = await client.put(`/api/item_categories/${args.category_id}/list_order`, payload);
            return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("bulk_update_stock", {
        title: "在庫一括設定（要有効化）",
        description: "複数商品・種類の在庫をまとめて絶対値設定します（最大50件、1件ずつ順に実行し成否を個別に返します）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
        inputSchema: { entries: z.array(z.object({
                item_id: z.number().int().min(1), count: z.number().int().min(0).max(100000),
                variation_id: z.number().int().min(0).optional()
            })).min(1).max(50),
            confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            if (!args.confirm)
                return ok({ dry_run: true, count: args.entries.length, entries: args.entries });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const results = [];
            for (const e of args.entries) {
                try {
                    const payload = { count: e.count, ...(e.variation_id !== undefined ? { variation_id: e.variation_id } : {}) };
                    // スナップショット取得に失敗した件は書き込まず失敗として報告する。
                    const snapshot = stockSnapshot(await fetchItemRec(e.item_id), e.item_id, e.variation_id);
                    results.push({ ...e, ok: true, result: await client.put(`/api/items/${e.item_id}/stock`, payload), snapshot, undo_instructions: snapshot.undo_instructions });
                }
                catch (ex) {
                    results.push({ ...e, ok: false, error: ex instanceof Error ? ex.message : String(ex) });
                }
            }
            return ok({ dry_run: false, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("bulk_create_item_drafts", {
        title: "商品下書き一括作成（非公開固定・要有効化）",
        description: "複数の商品下書きを非公開固定でまとめて作成します（最大20件、1件ずつ順に実行し成否を個別に返します）。公開はできません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.create。",
        inputSchema: { items: z.array(z.object({
                name: z.string().min(1).max(255), price: z.number().int().min(0).max(100000000),
                stock: z.number().int().min(0).max(1000000).optional(),
                detail: z.string().max(100000).optional(), identifier: z.string().max(255).optional()
            })).min(1).max(20),
            confirm: z.boolean().optional(), ...confirmProfileArg },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const payloads = args.items.map((i) => ({ name: i.name, price: i.price, stock: i.stock ?? 0,
                ...(i.detail !== undefined ? { detail: i.detail } : {}),
                ...(i.identifier !== undefined ? { identifier: i.identifier } : {}), visible: false }));
            if (!args.confirm)
                return ok({ dry_run: true, count: payloads.length, payloads, note: "全て非公開で作成されます。" });
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const results = [];
            for (const payload of payloads) {
                try {
                    results.push({ name: payload.name, ok: true, item: compactValue(await client.post("/api/items", payload)) });
                }
                catch (ex) {
                    results.push({ name: payload.name, ok: false, error: ex instanceof Error ? ex.message : String(ex) });
                }
            }
            const snapshot = creationSnapshot("bulk_create_item_drafts", `${payloads.length}件`, { existed: false }, "delete_item", "作成前は存在しませんでした。戻す（消す）場合は、作成された各商品IDを指定して delete_item（危険操作・既定無効）で1件ずつ削除してください。全て非公開のため放置しても表示されません。");
            return ok({ dry_run: false, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results, ...withUndo(snapshot) });
        }
        catch (e) {
            return err(e);
        }
    });
    // ---- 限界ループ候補のツール実装（#1 診断 / #18 休眠顧客 / #34 SNS文案 / #35 画像一括） ----
    server.registerTool("setup_diagnosis", {
        title: "セットアップ診断",
        description: "トークンの有無・接続可否・スコープ不足の可能性・各種有効化フラグの状態を診断し、失敗時は理由を分類して次の一手を示します。" +
            "トークンの値やショップ名・メールアドレス等の個人情報は一切返しません。接続確認は読み取りAPI（GET /api/user）を1件だけ呼び、レスポンス本文は破棄します。" +
            "導入直後や、認証・権限エラーで詰まったときに最初に使ってください。手順の全体像は docs/setup-guide.md です。必要なスコープ: user.read（接続確認時）。",
        inputSchema: {
            check_connection: z.boolean().optional().describe("falseで接続確認をせず設定状態だけ診断します（既定true）。"),
            intended_scopes: z.array(z.enum([
                "user.read", "items.read", "items.create", "items.update", "items.delete", "items.publish",
                "item_categories.write", "files.write", "orders.read", "orders.update", "orders.dispatch", "orders.cancel",
            ])).max(12).optional().describe("利用予定のスコープ。user.read以外はこの診断では未確認として切り分け案内を出します。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            const aliases = (process.env.BASE_MCP_SHOPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
            const missingShopTokens = aliases.filter((alias) => {
                const envKey = `BASE_MCP_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
                return !process.env[envKey]?.trim();
            }).length;
            const config = {
                tokenPresentInClient: client.hasToken(),
                tokenEnvPresent: Boolean(process.env.BASE_ACCESS_TOKEN?.trim()),
                writeEnabled: process.env.BASE_MCP_ENABLE_WRITE === "1",
                unmaskEnabled: process.env.BASE_MCP_UNMASK === "1",
                dangerGroupsEnabled: Object.keys(DANGER_GROUP_ENV)
                    .filter((g) => process.env[DANGER_GROUP_ENV[g]] === "1"),
                webhookConfigured: Boolean(process.env.BASE_MCP_WEBHOOK_URL?.trim()),
                multiShopAliasCount: aliases.length,
                multiShopMissingTokenCount: missingShopTokens,
            };
            let probe = { checked: false, ok: null, status: null };
            if (args.check_connection !== false && config.tokenPresentInClient) {
                try {
                    await client.get("/api/user"); // 本文は破棄する（個人情報を返さない）
                    probe = { checked: true, ok: true, status: 200 };
                }
                catch (e) {
                    // エラーメッセージ原文は返さず、ステータスだけを分類に使う。
                    probe = { checked: true, ok: false, status: e instanceof BaseApiError ? e.status : 0 };
                }
            }
            return ok({ ...buildSetupDiagnosis(config, probe, args.intended_scopes ?? []), mock_mode: mockMode, active_profile: activeProfile });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("dormant_customers", {
        title: "休眠顧客抽出（ハッシュ化）",
        description: "最終購入からの経過日数が閾値以上の顧客を抽出します。顧客はハッシュ化IDでのみ表示し、氏名・住所・メールアドレスそのものは返しません。" +
            "取得範囲の外の購入は見えないため、閾値より十分に古い ordered_from_date を指定してください（省略時は直近3ヶ月が対象で、それより前の最終購入は抽出できません）。" +
            "再訪促進の対象規模の把握に使ってください。必要なスコープ: orders.read。",
        inputSchema: {
            threshold_days: z.number().int().min(1).max(3650).optional().describe("休眠とみなす最終購入からの経過日数（既定90）。"),
            ordered_from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("検索開始日（YYYY-MM-DD、JST）。閾値より古い日付を推奨。範囲は最長1年。"),
            ordered_to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("検索終了日（YYYY-MM-DD、JST）。省略時は当日。"),
            as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("経過日数の基準日（YYYY-MM-DD、JST）。省略時は当日。"),
            min_orders: z.number().int().min(1).max(1000).optional().describe("対象とする最小購入回数（既定1）。リピーターだけ見たい場合は2以上。"),
            limit: z.number().int().min(1).max(200).optional().describe("返す顧客の最大件数（既定50、経過日数の長い順）。"),
            max_pages: z.number().int().min(1).max(20).optional().describe("取得する最大ページ数（既定5）。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            const { orders, truncated } = await fetchOrders(client, args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
            const now = args.as_of_date ? new Date(`${args.as_of_date}T12:00:00+09:00`) : new Date();
            const result = findDormantCustomers(orders, (mail) => createHash("sha256").update(mail).digest("hex").slice(0, 12), args.threshold_days ?? 90, now, args.limit ?? 50, args.min_orders ?? 1);
            return ok({ ...result, fetched_orders: orders.length, truncated });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("draft_sns_post", {
        title: "SNS告知文案の材料作成",
        description: "商品情報からSNS告知の見出し候補・本文案（標準／短文）・ハッシュタグ候補・注意書きをローカル生成します。投稿自体はしません。" +
            "入力された事実だけを使い、割引率は割引前・割引後の両価格がそろい実際に安い場合のみ計算します。根拠を確認できない誇大表現は入力にあっても採用しません。" +
            "item_idを指定すると商品名・価格・在庫・公開状態を読み取ります。必要なスコープ: items.read（item_id指定時）。",
        inputSchema: {
            name: z.string().min(1).max(255).optional().describe("商品名。item_id指定時は省略可。"),
            item_id: z.number().int().min(0).optional().describe("既存商品ID。指定時は商品情報を読み取ります。"),
            announcement_type: z.enum(["new", "restock", "event", "sale", "info"]).optional().describe("告知の種類（既定info）。"),
            features: z.array(z.string().max(255)).max(20).optional().describe("特徴の箇条書き（事実のみ）。"),
            price: z.number().int().min(0).optional().describe("価格（円）。item_id指定時は省略可。"),
            original_price: z.number().int().min(1).optional().describe("割引前の価格（円）。割引率の計算に使います。"),
            sale_price: z.number().int().min(0).optional().describe("割引後の価格（円）。"),
            tax_included: z.boolean().optional().describe("価格が税込かどうか。未指定時は注意書きで確認を促します。"),
            stock: z.number().int().min(0).optional().describe("在庫数（入力時点の事実）。"),
            period_text: z.string().max(100).optional().describe("期間・日時の事実テキスト（例: 12月20日〜12月25日）。"),
            event_name: z.string().max(100).optional().describe("イベント名（事実）。"),
            url: z.string().url().max(2048).refine((u) => u.startsWith("https://") || u.startsWith("http://"), "http(s) URLを指定してください")
                .optional().describe("商品ページ等のURL。"),
            category: z.string().max(100).optional().describe("カテゴリ名（ハッシュタグ候補の材料）。"),
            keywords: z.array(z.string().max(50)).max(20).optional().describe("ハッシュタグ候補の材料キーワード。"),
            tone: z.enum(["polite", "casual", "creator"]).optional().describe("文体。polite=丁寧、casual=くだけた、creator=頒布向け。"),
        },
        annotations: readOnly,
    }, async (args) => {
        try {
            let name = args.name;
            let price = args.price;
            let stock = args.stock;
            let itemHidden;
            if (args.item_id !== undefined) {
                const item = await client.get(`/api/items/${args.item_id}`);
                name = name ?? item.name;
                price = price ?? item.price;
                stock = stock ?? item.stock;
                itemHidden = item.visible === false;
            }
            if (!name)
                return err(new Error("name か item_id のどちらかが必要です。"));
            return ok(draftSnsPost({
                name,
                announcementType: args.announcement_type,
                features: args.features,
                price,
                originalPrice: args.original_price,
                salePrice: args.sale_price,
                taxIncluded: args.tax_included,
                stock,
                periodText: args.period_text,
                eventName: args.event_name,
                url: args.url,
                category: args.category,
                keywords: args.keywords,
                tone: args.tone,
                itemHidden,
            }));
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("bulk_add_item_images", {
        title: "商品画像一括追加（要有効化）",
        description: "複数画像のアップロード先発行から商品への追加までを1ツールにまとめたワークフローです（最大20件、1件ずつ順に実行し成否を個別に返します）。" +
            "手順: (1) stage=issue_upload_urls で content_types 分のアップロード先と file_id を発行 → (2) ファイル送信自体は利用者側で行います" +
            "（各 upload_url へ upload_fields 全項目＋file を multipart/form-data で送信。このツールはファイル自体を送信しません）→ " +
            "(3) stage=add_uploaded_images で送信済み file_ids を商品へ追加します。upload_url/upload_fields は期限付きの送信先情報のため共有しないでください。" +
            "部分的に失敗した場合は成功分を巻き戻さず、成否を正直に報告します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビュー（dry-run）だけ返します。" +
            "必要なスコープ: files.write（発行）/ items.read・items.update（追加）。",
        inputSchema: {
            item_id: z.number().int().min(1).describe("画像を追加する商品ID。"),
            stage: z.enum(["issue_upload_urls", "add_uploaded_images"]).optional()
                .describe("issue_upload_urls=アップロード先発行（既定）、add_uploaded_images=送信済みfile_idの商品への追加。"),
            content_types: z.array(z.enum(["image/gif", "image/jpeg", "image/png"])).min(1).max(20).optional()
                .describe("発行する画像の形式一覧（issue_upload_urls時に必須、最大20件）。"),
            file_ids: z.array(z.string().min(1).max(1024)).min(1).max(20).optional()
                .describe("送信済みfile_id一覧（add_uploaded_images時に必須、最大20件、重複不可）。"),
            confirm: z.boolean().optional().describe("trueのときだけ実際に発行・追加します。省略時はプレビューだけ返します。"), ...confirmProfileArg,
        },
        annotations: writeAnn,
    }, async (args) => {
        try {
            const stage = args.stage ?? "issue_upload_urls";
            if (stage === "issue_upload_urls" && !args.content_types?.length) {
                return err(new Error("stage=issue_upload_urls では content_types が必須です。"));
            }
            if (stage === "add_uploaded_images" && !args.file_ids?.length) {
                return err(new Error("stage=add_uploaded_images では file_ids が必須です。先に stage=issue_upload_urls で発行し、ファイル送信を済ませてください。"));
            }
            if (args.file_ids && new Set(args.file_ids).size !== args.file_ids.length) {
                return err(new Error("file_idsに重複があります。同じ画像を2回追加しないよう確認してください。"));
            }
            const count = stage === "issue_upload_urls" ? args.content_types.length : args.file_ids.length;
            const workflow = [
                "1. stage=issue_upload_urls でアップロード先と file_id を発行する",
                "2. ファイル送信は利用者側で、各 upload_url へ upload_fields 全項目＋file を multipart/form-data で送信する（このツールはファイル自体を送信しません）",
                "3. stage=add_uploaded_images で送信済み file_ids を商品へ追加する",
            ];
            if (!args.confirm) {
                return ok({
                    dry_run: true, item_id: args.item_id, stage, count,
                    ...(stage === "issue_upload_urls" ? { content_types: args.content_types } : { file_id_lengths: args.file_ids.map((f) => f.length) }),
                    workflow,
                    note: "プレビューです。実行するには confirm=true を指定してください。商品画像は最大20枚までです。",
                });
            }
            const gate = writeGate(args.confirm, args.confirm_profile);
            if (gate)
                return gate;
            const results = [];
            if (stage === "issue_upload_urls") {
                for (const [index, contentType] of args.content_types.entries()) {
                    try {
                        const result = await client.post("/api/files", { purpose: "item_image", content_type: contentType });
                        results.push({ index, content_type: contentType, ok: true, result });
                    }
                    catch (ex) {
                        results.push({ index, content_type: contentType, ok: false, error: ex instanceof Error ? ex.message : String(ex) });
                    }
                }
            }
            else {
                for (const [index, fileId] of args.file_ids.entries()) {
                    try {
                        const result = await client.post(`/api/items/${args.item_id}/images`, { file_id: fileId });
                        results.push({ index, file_id_length: fileId.length, ok: true, result });
                    }
                    catch (ex) {
                        results.push({ index, file_id_length: fileId.length, ok: false, error: ex instanceof Error ? ex.message : String(ex) });
                    }
                }
            }
            const succeeded = results.filter((r) => r.ok).length;
            const failed = results.length - succeeded;
            const snapshot = creationSnapshot("bulk_add_item_images", String(args.item_id), { item_id: args.item_id, stage }, "delete_item_image", stage === "issue_upload_urls"
                ? "発行したアップロード先・file_idには期限があり、取り消しは不要です（使わなければ失効します）。"
                : "戻す場合は、追加された各画像IDを指定して delete_item_image（危険操作・既定無効）で1件ずつ削除してください。");
            return ok({
                dry_run: false, item_id: args.item_id, stage, succeeded, failed, ...withUndo(snapshot),
                partial_success: succeeded > 0 && failed > 0,
                results,
                workflow,
                note: failed > 0
                    ? "失敗した分だけを再実行してください。成功分は巻き戻していません（発行済みアップロード先には期限があります）。"
                    : stage === "issue_upload_urls"
                        ? "発行完了です。次にファイル送信（利用者側）を行い、stage=add_uploaded_images で file_ids を追加してください。"
                        : "追加完了です。list_item_images で並び順を確認し、必要なら reorder_item_images で並び替えてください。",
            });
        }
        catch (e) {
            return err(e);
        }
    });
    // ---- 危険操作12件（v0.6.0、docs/design-dangerous-ops.md） ----
    // 共通: 現在状態を取得してプレビューを作り、confirm:true と
    // confirm_target_id の完全一致とグループ別フラグがそろったときだけ実行する。
    // 注文系の入出力は常にマスキングし、監査ログに対象ID以外を残さない。
    const dangerAnn = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
    /**
     * Elicitation による実行直前確認（#47）。
     * SDK（@modelcontextprotocol/sdk 1.32.2）の server.elicitInput（formモード）を使う。
     * クライアントが elicitation capability を宣言していない場合は null（従来の
     * confirm_target_id 一致のみで実行）。宣言している場合は、利用者が対象IDを
     * 再入力し「取り消し可否を理解した」にチェックするまで実行しない（fail-closed）。
     * 誤動作するクライアント向けに BASE_MCP_DISABLE_ELICITATION=1 で無効化できる。
     */
    const elicitDangerConfirmation = async (tool, targetId, undoable) => {
        if (process.env.BASE_MCP_DISABLE_ELICITATION === "1")
            return null;
        const capabilities = server.server.getClientCapabilities();
        if (!capabilities?.elicitation)
            return null;
        let result;
        try {
            result = await server.server.elicitInput({
                mode: "form",
                message: `危険操作 ${tool}（対象ID: ${targetId}、プロファイル: ${activeProfile}）を実行します。` +
                    (undoable ? "この操作は後から戻せます。" : "この操作は取り消せません（undo不可）。") +
                    "対象IDを再入力して確認してください。",
                requestedSchema: {
                    type: "object",
                    properties: {
                        confirm_target_id: {
                            type: "string",
                            title: "対象IDの再入力",
                            description: `"${targetId}" と正確に入力してください`,
                        },
                        acknowledged: {
                            type: "boolean",
                            title: undoable ? "内容を確認した" : "取り消せないことを理解した",
                            default: false,
                        },
                    },
                    required: ["confirm_target_id", "acknowledged"],
                },
            });
        }
        catch (e) {
            return (`実行しませんでした。Elicitation確認でエラーが発生しました: ${e instanceof Error ? e.message : String(e)}。` +
                "クライアント側のElicitation実装に問題がある場合は、環境変数 BASE_MCP_DISABLE_ELICITATION=1 で無効化できます" +
                "（その場合も confirm_target_id の一致確認は必須のままです）。");
        }
        if (result.action !== "accept") {
            return "実行しませんでした。Elicitation確認で承認されませんでした（キャンセル／拒否）。";
        }
        const content = result.content ?? {};
        if (content.confirm_target_id !== targetId || content.acknowledged !== true) {
            return (`実行しませんでした。Elicitation確認の入力が一致しません。` +
                `対象ID "${targetId}" の正確な再入力と確認チェックの両方が必要です。`);
        }
        return null;
    };
    const runDangerous = async (opts) => {
        // 書き込み前スナップショット（#48）: 現在状態（マスキング済み）と undo 可否を常時添える。
        const snapshot = dangerousSnapshot(opts.tool, opts.targetId, opts.preview.current, String(opts.preview.reversibility ?? "不可"));
        const preview = {
            tool: opts.tool,
            group: DANGER_GROUP_LABEL[opts.group],
            target_id: opts.targetId,
            active_profile: activeProfile,
            required_env: ["BASE_MCP_ENABLE_WRITE=1", `${DANGER_GROUP_ENV[opts.group]}=1`],
            required_confirm_target_id: opts.targetId,
            ...(profilesConfigured(process.env) ? { required_confirm_profile: activeProfile } : {}),
            ...opts.preview,
            snapshot,
            undo_instructions: snapshot.undo_instructions,
        };
        if (!opts.confirm) {
            return ok({ dry_run: true, executed: false, ...preview });
        }
        const blocked = dangerGate(opts.group, process.env.BASE_MCP_ENABLE_WRITE === "1", process.env, opts.targetId, opts.confirmTargetId)
            ?? profileGateError(opts.confirmProfile);
        if (blocked) {
            return ok({ dry_run: false, executed: false, blocked_reason: blocked, ...preview });
        }
        // Elicitation（#47）: クライアントが対応していれば、実行直前に利用者本人へ
        // 対象IDの再入力を求める。非対応クライアントでは従来の confirm_target_id のみで進む。
        const elicitationBlocked = await elicitDangerConfirmation(opts.tool, opts.targetId, snapshot.undoable);
        if (elicitationBlocked) {
            return ok({ dry_run: false, executed: false, blocked_reason: elicitationBlocked, ...preview });
        }
        try {
            const result = await opts.execute();
            const noBody = result === undefined || result === null;
            auditLog({
                ts: new Date().toISOString(),
                tool: opts.tool,
                group: opts.group,
                target_id: opts.targetId,
                result: noBody ? "executed_no_body" : "executed",
            });
            return ok({
                executed: true,
                tool: opts.tool,
                target_id: opts.targetId,
                active_profile: activeProfile,
                snapshot,
                undo_instructions: snapshot.undo_instructions,
                ...(noBody
                    ? { note: opts.noBodyNote ?? "成功しました（レスポンス本文なし）。同じリクエストを再送せず、対象を取得して状態を確認してください。" }
                    : { result }),
            });
        }
        catch (e) {
            auditLog({
                ts: new Date().toISOString(),
                tool: opts.tool,
                group: opts.group,
                target_id: opts.targetId,
                result: "failed",
            });
            throw e;
        }
    };
    const dangerDesc = (group, body, reversibility, scopes) => `【危険】${DANGER_GROUP_LABEL[group]}。${body} 取り消し: ${reversibility} ` +
        `実行には BASE_MCP_ENABLE_WRITE=1 と ${DANGER_GROUP_ENV[group]}=1、confirm:true、` +
        `confirm_target_id への対象IDの正確な再入力が必要です（省略時は現在状態と影響のプレビューだけ返します）。` +
        `必要なスコープ: ${scopes}。`;
    const confirmArgs = {
        confirm: z.boolean().optional().describe("trueで実行。省略・falseはプレビュー（dry-run）"),
        confirm_target_id: z.string().optional().describe("対象IDの明示一致確認。プレビューの required_confirm_target_id を正確に再入力"),
        ...confirmProfileArg,
    };
    const unwrap = (data, key) => {
        if (data === null || typeof data !== "object")
            return undefined;
        const obj = data;
        const inner = obj[key];
        return (inner !== null && typeof inner === "object" ? inner : obj);
    };
    const fetchItemRaw = async (itemId) => ({ item: unwrap(await client.get(`/api/items/${itemId}`), "item") });
    const fetchCategoryRaw = async (categoryId) => ({ category: unwrap(await client.get(`/api/item_categories/${categoryId}`), "category") });
    const fetchOrderRaw = async (uniqueKey) => ({ order: unwrap(await client.get(`/api/orders/${encodeURIComponent(uniqueKey)}`), "order") });
    const orderLines = (order) => (Array.isArray(order.lines) ? order.lines : []);
    const orderPreview = (order, lineIds) => ({
        unique_key: order.unique_key,
        status: order.status,
        total: order.amounts?.total ?? order.total,
        payment_method: order.payment?.method ?? order.payment_method,
        ordered_at: order.ordered_at,
        lines: orderLines(order).map((l) => ({
            id: l.id,
            title: l.title,
            status: l.status,
            price: l.price,
            amount: l.amount,
            ...(lineIds ? { targeted: lineIds.includes(Number(l.id)) } : {}),
        })),
        customer_masked: maskPersonalInfo(order.customer ?? null),
    });
    const requireOrderLines = (order, lineIds) => {
        const ids = orderLines(order).map((l) => Number(l.id));
        const missing = lineIds.filter((id) => !ids.includes(id));
        if (missing.length > 0) {
            throw new Error(`注文に存在しない明細IDがあります: ${missing.join(", ")}（注文の明細ID: ${ids.join(", ")}）`);
        }
    };
    const noBodyOrderNote = "成功しましたが注文本体は返りませんでした（204）。同じリクエストを再送せず、get_order で注文状態を確認してください。";
    server.registerTool("delete_item", {
        title: "商品削除",
        description: dangerDesc("delete", "商品を削除します。種類・画像・カテゴリ付けも失われます。", "不可（復元できません）", "items.read / items.delete"),
        annotations: dangerAnn,
        inputSchema: { item_id: z.number().int().positive(), ...confirmArgs },
    }, async ({ item_id, confirm, confirm_target_id, confirm_profile }) => {
        const { item } = await fetchItemRaw(item_id);
        if (!item)
            throw new Error(`商品が見つかりません: item_id=${item_id}`);
        return runDangerous({
            group: "delete", tool: "delete_item", targetId: String(item_id), confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { id: item.id, title: item.title ?? item.name, visible: item.visible, price: item.price, stock: item.stock,
                    variations: Array.isArray(item.variations) ? item.variations.length : undefined,
                    images: Array.isArray(item.images) ? item.images.length : undefined,
                    categories: Array.isArray(item.categories) ? item.categories.length : undefined },
                impact: ["商品・種類・画像・カテゴリ付けが削除され、復元できません"],
                reversibility: "不可",
            },
            execute: () => client.delete(`/api/items/${item_id}`),
        });
    });
    server.registerTool("set_item_visibility", {
        title: "商品の公開・非公開切替",
        description: dangerDesc("publish", "商品の公開状態を切り替えます。公開するとショップに表示され購入可能になります。", "可（再切替で戻せます）", "items.read / items.publish"),
        annotations: dangerAnn,
        inputSchema: { item_id: z.number().int().positive(), visible: z.boolean().describe("trueで公開、falseで非公開"), ...confirmArgs },
    }, async ({ item_id, visible, confirm, confirm_target_id, confirm_profile }) => {
        const { item } = await fetchItemRaw(item_id);
        if (!item)
            throw new Error(`商品が見つかりません: item_id=${item_id}`);
        return runDangerous({
            group: "publish", tool: "set_item_visibility", targetId: String(item_id), confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { id: item.id, title: item.title ?? item.name, visible: item.visible },
                proposed: { visible },
                impact: [visible ? "ショップに公開され、購入可能になります" : "非公開になり、購入できなくなります",
                    ...(item.visible === visible ? ["既に同じ状態です（実行しても変化しません）"] : [])],
                reversibility: "可",
            },
            execute: () => client.put(`/api/items/${item_id}/visibility`, { visible }),
        });
    });
    server.registerTool("delete_category", {
        title: "カテゴリ削除",
        description: dangerDesc("delete", "カテゴリを削除します。付けられていた商品との関連も外れます。", "不可（カテゴリ自体は復元できません）", "items.read / item_categories.write"),
        annotations: dangerAnn,
        inputSchema: { category_id: z.number().int().positive(), ...confirmArgs },
    }, async ({ category_id, confirm, confirm_target_id, confirm_profile }) => {
        const { category } = await fetchCategoryRaw(category_id);
        if (!category)
            throw new Error(`カテゴリが見つかりません: category_id=${category_id}`);
        return runDangerous({
            group: "delete", tool: "delete_category", targetId: String(category_id), confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { id: category.id, name: category.name },
                impact: ["カテゴリが削除され、商品との関連も外れます。商品自体は削除されません"],
                reversibility: "不可",
            },
            execute: () => client.delete(`/api/item_categories/${category_id}`),
        });
    });
    server.registerTool("delete_variation", {
        title: "種類削除",
        description: dangerDesc("delete", "商品の種類（色・サイズ等）を削除します。その種類の在庫も失われます。", "不可", "items.read / items.update"),
        annotations: dangerAnn,
        inputSchema: { item_id: z.number().int().positive(), variation_id: z.number().int().positive(), ...confirmArgs },
    }, async ({ item_id, variation_id, confirm, confirm_target_id, confirm_profile }) => {
        const data = (await client.get(`/api/items/${item_id}/variations`));
        const variation = (Array.isArray(data) ? data : data.variations ?? []).find((v) => Number(v.id) === variation_id);
        if (!variation)
            throw new Error(`種類が見つかりません: item_id=${item_id}, variation_id=${variation_id}`);
        return runDangerous({
            group: "delete", tool: "delete_variation", targetId: `${item_id}:${variation_id}`, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { item_id, variation_id, name: variation.name, stock: variation.stock },
                impact: ["種類とその在庫が削除され、復元できません"],
                reversibility: "不可",
            },
            execute: () => client.delete(`/api/items/${item_id}/variations/${variation_id}`),
        });
    });
    server.registerTool("delete_item_image", {
        title: "商品画像削除",
        description: dangerDesc("delete", "商品画像を削除します。", "不可（再アップロードが必要です）", "items.read / items.update"),
        annotations: dangerAnn,
        inputSchema: { item_id: z.number().int().positive(), image_id: z.number().int().positive(), ...confirmArgs },
    }, async ({ item_id, image_id, confirm, confirm_target_id, confirm_profile }) => {
        const data = (await client.get(`/api/items/${item_id}/images`));
        const image = (Array.isArray(data) ? data : data.images ?? []).find((i) => Number(i.id) === image_id);
        if (!image)
            throw new Error(`画像が見つかりません: item_id=${item_id}, image_id=${image_id}`);
        return runDangerous({
            group: "delete", tool: "delete_item_image", targetId: `${item_id}:${image_id}`, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { item_id, image_id, url: image.url },
                impact: ["画像が削除されます。戻すには再アップロードが必要です"],
                reversibility: "不可",
            },
            execute: () => client.delete(`/api/items/${item_id}/images/${image_id}`),
        });
    });
    server.registerTool("remove_item_from_category", {
        title: "カテゴリから商品を外す",
        description: dangerDesc("delete", "カテゴリから商品を外します。商品自体は削除されません。", "可（add_item_to_category で戻せます）", "items.read / items.update"),
        annotations: dangerAnn,
        inputSchema: { category_id: z.number().int().positive(), item_id: z.number().int().positive(), ...confirmArgs },
    }, async ({ category_id, item_id, confirm, confirm_target_id, confirm_profile }) => {
        const { category } = await fetchCategoryRaw(category_id);
        if (!category)
            throw new Error(`カテゴリが見つかりません: category_id=${category_id}`);
        const { item } = await fetchItemRaw(item_id);
        if (!item)
            throw new Error(`商品が見つかりません: item_id=${item_id}`);
        const cats = (Array.isArray(item.categories) ? item.categories : []);
        const member = cats.some((c) => Number(c.id) === category_id);
        return runDangerous({
            group: "delete", tool: "remove_item_from_category", targetId: `${category_id}:${item_id}`, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { category_id, category_name: category.name, item_id, item_title: item.title ?? item.name, member },
                impact: [member ? "商品がこのカテゴリから外れます（商品自体は残ります）" : "商品はこのカテゴリに付いていません（実行しても変化しない可能性があります）"],
                reversibility: "可",
            },
            execute: () => client.delete(`/api/item_categories/${category_id}/items/${item_id}`),
        });
    });
    server.registerTool("dispatch_order", {
        title: "注文発送",
        description: dangerDesc("dispatch_cancel", "注文明細を発送済みにします。購入者へ発送通知メールが送られ、後払い等の決済が確定します。部分発送が可能です。伝票番号・コメントは監査ログに残しません。", "不可（発送通知と決済確定は取り消せません）", "orders.read / orders.dispatch"),
        annotations: dangerAnn,
        inputSchema: {
            unique_key: z.string().min(1),
            order_line_ids: z.array(z.number().int().positive()).min(1).describe("発送する注文明細ID（1件以上）"),
            delivery_company_id: z.number().int().positive().optional(),
            tracking_number: z.string().max(255).optional(),
            comment: z.string().max(1000).optional(),
            ...confirmArgs,
        },
    }, async ({ unique_key, order_line_ids, delivery_company_id, tracking_number, comment, confirm, confirm_target_id, confirm_profile }) => {
        const { order } = await fetchOrderRaw(unique_key);
        if (!order)
            throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
        requireOrderLines(order, order_line_ids);
        return runDangerous({
            group: "dispatch_cancel", tool: "dispatch_order", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: orderPreview(order, order_line_ids),
                proposed: { order_line_ids, delivery_company_id: delivery_company_id ?? null,
                    has_tracking_number: Boolean(tracking_number), has_comment: Boolean(comment) },
                impact: ["購入者へ発送通知メールが送信されます", "後払い等の決済が確定します", "対象明細が発送済みになります"],
                reversibility: "不可",
            },
            execute: async () => {
                const res = await client.post(`/api/orders/${encodeURIComponent(unique_key)}/dispatch`, {
                    order_line_ids,
                    ...(delivery_company_id !== undefined ? { delivery_company_id } : {}),
                    ...(tracking_number !== undefined ? { tracking_number } : {}),
                    ...(comment !== undefined ? { comment } : {}),
                });
                return res === undefined || res === null ? res : maskPersonalInfo(res);
            },
            noBodyNote: noBodyOrderNote,
        });
    });
    server.registerTool("cancel_order", {
        title: "注文キャンセル",
        description: dangerDesc("dispatch_cancel", "注文明細をキャンセルします。決済がキャンセルされ、購入者へキャンセル通知メールが送られます。部分キャンセルは代引き等一部の決済手段に限られ、それ以外は未発送明細を全て指定する必要があります。", "不可", "orders.read / orders.cancel"),
        annotations: dangerAnn,
        inputSchema: {
            unique_key: z.string().min(1),
            order_line_ids: z.array(z.number().int().positive()).min(1).describe("キャンセルする注文明細ID（1件以上）"),
            ...confirmArgs,
        },
    }, async ({ unique_key, order_line_ids, confirm, confirm_target_id, confirm_profile }) => {
        const { order } = await fetchOrderRaw(unique_key);
        if (!order)
            throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
        requireOrderLines(order, order_line_ids);
        return runDangerous({
            group: "dispatch_cancel", tool: "cancel_order", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: orderPreview(order, order_line_ids),
                proposed: { order_line_ids },
                impact: ["決済がキャンセルされます", "購入者へキャンセル通知メールが送信されます",
                    "部分キャンセルは決済手段により制限されます（代引き等以外は未発送明細を全て指定）"],
                reversibility: "不可",
            },
            execute: async () => {
                const res = await client.post(`/api/orders/${encodeURIComponent(unique_key)}/cancel`, { order_line_ids });
                return res === undefined || res === null ? res : maskPersonalInfo(res);
            },
            noBodyNote: noBodyOrderNote,
        });
    });
    server.registerTool("update_order_amounts", {
        title: "注文内容（明細・金額）更新",
        description: dangerDesc("order_personal_update", "注文の明細・送料・金額調整を全置換で更新します。全明細の指定が必須で、数量0の明細はキャンセルされます。金額が同じでもショップと購入者へ変更メールが送られ、決済金額も変更される場合があります。", "一部可（変更メールと決済金額変更は取り消せません）", "orders.read / orders.update"),
        annotations: dangerAnn,
        inputSchema: {
            unique_key: z.string().min(1),
            lines: z.array(z.object({
                id: z.number().int().positive(),
                price: z.number().int().min(0),
                amount: z.number().int().min(0).describe("数量。0でその明細をキャンセル"),
                shipping_fee: z.number().int().min(0),
                options: z.array(z.object({ option_id: z.number().int().positive(), price: z.number().int().min(0) })),
            })).min(1),
            shipping_lines: z.array(z.object({
                order_line_ids: z.array(z.number().int().positive()),
                shipping_fee: z.number().int().min(0),
            })).describe("明細グループ送料。使わない注文は空配列"),
            amounts: z.object({
                shipping_fee: z.number().int().min(0),
                coupon_discount: z.object({ amount: z.number().int().min(0) }),
                adjustment: z.object({ amount: z.number().int().max(0).describe("金額調整（0以下）") }),
            }),
            ...confirmArgs,
        },
    }, async ({ unique_key, lines, shipping_lines, amounts, confirm, confirm_target_id, confirm_profile }) => {
        const { order } = await fetchOrderRaw(unique_key);
        if (!order)
            throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
        const currentIds = orderLines(order).map((l) => Number(l.id)).sort((a, b) => a - b);
        const proposedIds = lines.map((l) => l.id).sort((a, b) => a - b);
        if (JSON.stringify(currentIds) !== JSON.stringify(proposedIds)) {
            throw new Error(`全明細の指定が必要です。現在の明細ID: ${currentIds.join(", ")} / 指定: ${proposedIds.join(", ")}`);
        }
        const proposedSubtotal = lines.reduce((sum, l) => sum + l.price * l.amount + l.shipping_fee +
            l.options.reduce((s2, o) => s2 + o.price * l.amount, 0), 0);
        return runDangerous({
            group: "order_personal_update", tool: "update_order_amounts", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: orderPreview(order),
                proposed: { lines, shipping_lines, amounts, proposed_lines_subtotal: proposedSubtotal },
                impact: ["ショップと購入者へ注文金額変更メールが送信されます（金額が同じでも送信）",
                    "決済手段・注文状態により決済金額が変更されます", "数量0の明細はキャンセルされます"],
                reversibility: "一部可",
            },
            execute: async () => {
                const res = await client.put(`/api/orders/${encodeURIComponent(unique_key)}`, { lines, shipping_lines, amounts });
                return res === undefined || res === null ? res : maskPersonalInfo(res);
            },
            noBodyNote: noBodyOrderNote,
        });
    });
    server.registerTool("update_order_customer_email", {
        title: "注文メールアドレス更新",
        description: dangerDesc("order_personal_update", "注文の購入者メールアドレスを変更します。氏名・住所は変更しません。ショップと購入者へ変更通知メールが送られます。新しいメールアドレスは表示・監査ログではマスキングされます。", "一部可（通知メールは取り消せません）", "orders.read / orders.update"),
        annotations: dangerAnn,
        inputSchema: {
            unique_key: z.string().min(1),
            mail_address: z.string().email().max(255),
            ...confirmArgs,
        },
    }, async ({ unique_key, mail_address, confirm, confirm_target_id, confirm_profile }) => {
        const { order } = await fetchOrderRaw(unique_key);
        if (!order)
            throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
        return runDangerous({
            group: "order_personal_update", tool: "update_order_customer_email", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: orderPreview(order),
                proposed: maskPersonalInfo({ mail_address }),
                impact: ["ショップと購入者へメールアドレス変更通知が送信されます", "以後の注文連絡は新しいアドレスへ送られます"],
                reversibility: "一部可",
            },
            execute: async () => {
                const res = await client.put(`/api/orders/${encodeURIComponent(unique_key)}/customer`, { mail_address });
                return res === undefined || res === null ? res : maskPersonalInfo(res);
            },
            noBodyNote: noBodyOrderNote,
        });
    });
    server.registerTool("update_order_shipping_address", {
        title: "注文配送先更新",
        description: dangerDesc("order_personal_update", "注文の配送先（氏名・住所・電話）を変更します。配送先の国は変更できません。ショップと購入者へお届け先変更メールが送られます。入力値は表示・監査ログではマスキングされます。", "一部可（通知メールは取り消せません）", "orders.read / orders.update"),
        annotations: dangerAnn,
        inputSchema: {
            unique_key: z.string().min(1),
            name_first: z.string().min(1),
            name_last: z.string().min(1),
            zip_code: z.string().min(1),
            prefecture: z.string().min(1),
            address: z.string().min(1),
            address2: z.string().describe("建物名等。無ければ空文字"),
            tel: z.string().min(1),
            ...confirmArgs,
        },
    }, async ({ unique_key, name_first, name_last, zip_code, prefecture, address, address2, tel, confirm, confirm_target_id, confirm_profile }) => {
        const { order } = await fetchOrderRaw(unique_key);
        if (!order)
            throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
        const body = {
            name: { first: name_first, last: name_last },
            address: { zip_code, prefecture, address, address2, tel },
        };
        return runDangerous({
            group: "order_personal_update", tool: "update_order_shipping_address", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: orderPreview(order),
                proposed: maskPersonalInfo(body),
                impact: ["ショップと購入者へお届け先変更メールが送信されます", "配送先の国は変更できません"],
                reversibility: "一部可",
            },
            execute: async () => {
                const res = await client.put(`/api/orders/${encodeURIComponent(unique_key)}/shipping`, body);
                return res === undefined || res === null ? res : maskPersonalInfo(res);
            },
            noBodyNote: noBodyOrderNote,
        });
    });
    server.registerTool("update_order_delivery_datetime", {
        title: "配送希望日時更新",
        description: dangerDesc("order_personal_update", "注文の配送希望日・時間帯を変更します。両方nullで希望を解除できます。ショップと購入者へ変更通知メールが送られます。時間帯は開始・終了時刻を連結した4桁（例: 1214）です。", "一部可（通知メールは取り消せません）", "orders.read / orders.update"),
        annotations: dangerAnn,
        inputSchema: {
            unique_key: z.string().min(1),
            delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe("YYYY-MM-DD。nullで解除"),
            delivery_time_zone: z.string().regex(/^\d{4}$/).nullable().optional().describe("例: 1214。nullで解除"),
            ...confirmArgs,
        },
    }, async ({ unique_key, delivery_date, delivery_time_zone, confirm, confirm_target_id, confirm_profile }) => {
        const { order } = await fetchOrderRaw(unique_key);
        if (!order)
            throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
        const body = { delivery_date: delivery_date ?? null, delivery_time_zone: delivery_time_zone ?? null };
        return runDangerous({
            group: "order_personal_update", tool: "update_order_delivery_datetime", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
            preview: {
                current: { ...orderPreview(order), delivery_date: order.delivery_date ?? null, delivery_time_zone: order.delivery_time_zone ?? null },
                proposed: body,
                impact: ["ショップと購入者へ配送希望日時変更メールが送信されます"],
                reversibility: "一部可",
            },
            execute: async () => {
                const res = await client.put(`/api/orders/${encodeURIComponent(unique_key)}/delivery`, body);
                return res === undefined || res === null ? res : maskPersonalInfo(res);
            },
            noBodyNote: noBodyOrderNote,
        });
    });
    // ---- マルチショッププロファイル（#50） ----
    server.registerTool("list_shop_profiles", {
        title: "ショッププロファイル一覧",
        description: "定義済みショッププロファイル（名前→トークンの環境変数名）と現在の操作対象を一覧します。トークンの値は返しません（有無のみ）。" +
            "定義は環境変数 BASE_MCP_PROFILES=\"main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB\" 形式、または既存の BASE_MCP_SHOPS（トークンは BASE_MCP_TOKEN_<名前大文字>）です。" +
            "未定義時は既定トークンの default のみです。書き込み前に、意図したショップが active か必ず確認してください。",
        inputSchema: {},
        annotations: readOnly,
    }, async () => {
        try {
            return ok({
                active_profile: activeProfile,
                mock_mode: mockMode,
                profiles: describeShopProfiles(process.env, activeProfile),
                note: "プロファイル切替は switch_shop_profile（confirm必須）で行います。プロファイル定義時は、書き込み実行に confirm_profile への現在プロファイル名の明示一致が必須です（誤爆防止）。",
            });
        }
        catch (e) {
            return err(e);
        }
    });
    server.registerTool("switch_shop_profile", {
        title: "ショッププロファイル切替",
        description: "操作対象ショップ（プロファイル）を切り替えます。以後の全ツール（読み取り・書き込み・Resources）が切替先ショップに対して実行されます。" +
            "【注意】切替を忘れると、意図しないショップへ書き込む事故につながります。confirm=true を指定しない限りプレビューだけ返し、切り替えません。" +
            "プロファイル定義時は書き込み実行に confirm_profile の明示一致も必須です。トークンの値は返しません。",
        inputSchema: {
            profile: z.string().min(1).max(64).describe("切替先プロファイル名。list_shop_profiles で確認できます。default で既定トークンへ戻ります。"),
            confirm: z.boolean().optional().describe("trueのときだけ実際に切り替えます。省略時はプレビューだけ返します。"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    }, async (args) => {
        try {
            const target = findShopProfile(process.env, args.profile);
            if (!target) {
                const names = allShopProfiles(process.env).map((p) => p.name).join(", ");
                return err(new Error(`プロファイル "${args.profile}" は定義されていません。定義済み: ${names}。BASE_MCP_PROFILES か BASE_MCP_SHOPS で定義してください。`));
            }
            const tokenPresent = Boolean(process.env[target.tokenEnv]?.trim());
            if (!args.confirm) {
                return ok({
                    dry_run: true,
                    current_profile: activeProfile,
                    target_profile: target.name,
                    token_env: target.tokenEnv,
                    token_present: tokenPresent,
                    warning: "切り替えると以後の全ツールが切替先ショップを対象にします。実行するには confirm=true を指定してください。",
                });
            }
            if (target.name === "default" && target.source === "default") {
                client = initialClient;
            }
            else {
                const token = process.env[target.tokenEnv];
                if (!token) {
                    return err(new Error(`プロファイル "${target.name}" のトークンが未設定です。環境変数 ${target.tokenEnv} を設定してください。切替は行っていません。`));
                }
                client = clientFactory(token);
            }
            const previous = activeProfile;
            activeProfile = target.name;
            return ok({
                dry_run: false,
                previous_profile: previous,
                active_profile: activeProfile,
                warning: `操作対象を "${activeProfile}" に切り替えました。以後の書き込みはこのショップへ実行されます。書き込み時は confirm_profile="${activeProfile}" の明示が必要です。`,
            });
        }
        catch (e) {
            return err(e);
        }
    });
    // ---- 外部評価対応 #71-81（品質・効率・信頼性） ----
    server.registerTool("recommend_tools", {
        title: "ツール自動選択補助",
        description: "やりたいことを日本語で渡すと、使うべきツールの候補を順に返します。ツール選択に迷ったら最初に使ってください。API呼び出しはしません。",
        inputSchema: { query: z.string().min(1).max(500).describe("やりたいこと。例: 今月の売上と在庫状況を分析して") },
        annotations: readOnly,
    }, async (args) => ok(envelope({ query: args.query, recommended_tools: recommendTools(args.query) })));
    server.registerTool("server_metrics", {
        title: "可観測性メトリクス",
        description: "このプロセスのAPI呼び出し数・エラー率・平均応答時間・再試行数・キャッシュ命中率を返します。トークンや個人情報は含みません。",
        inputSchema: {}, annotations: readOnly,
    }, async () => ok(envelope(client.metricsSummary(), { active_profile: activeProfile })));
    server.registerTool("shop_overview", {
        title: "ショップ総合概要（統合実行）",
        description: "ショップ情報・商品数・在庫僅少・未発送・直近売上を1回の呼び出しでまとめて返します。複数ツールの往復を削減します。読み取りのみ。必要なスコープ: user.read / items.read / orders.read。",
        inputSchema: { days: z.number().int().min(1).max(90).optional().describe("売上集計日数（既定30）") },
        annotations: readOnly,
    }, async (args) => {
        try {
            const days = args.days ?? 30;
            const [shop, items, orders] = await Promise.all([
                client.get("/api/user"),
                fetchItems(client, 500),
                client.get("/api/orders", { limit: 100, offset: 0 }).catch(() => []),
            ]);
            const since = Date.now() - days * 86400000;
            const recent = (Array.isArray(orders) ? orders : []).filter((o) => {
                const t = Date.parse(String(o.ordered_at ?? ""));
                return Number.isFinite(t) && t >= since;
            });
            return ok(envelope({
                shop: { name: shop.shop?.name ?? null, url: shop.shop?.url ?? null },
                item_count: items.length,
                low_stock: findLowStock(items, 5).slice(0, 20),
                undispatched: findUndispatched(Array.isArray(orders) ? orders : []).slice(0, 20),
                sales: summarizeSales(recent),
            }, { days, active_profile: activeProfile }));
        }
        catch (e) {
            return err(e);
        }
    });
    // ---- MCP Resources（#47、読み取りのみ・個人情報なし） ----
    const resourceJson = (uri, data) => ({
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data) }],
    });
    server.registerResource("shop", "base://shop", {
        title: "ショップ情報",
        description: "現在のプロファイルのショップ名・公開URL（読み取りのみ）。アカウントのメールアドレス等の個人情報は含みません。必要なスコープ: user.read。",
        mimeType: "application/json",
    }, async (uri) => {
        const data = await client.get("/api/user");
        return resourceJson(uri.href, {
            resource: "base://shop", active_profile: activeProfile, mock_mode: mockMode,
            shop: { name: data.shop?.name ?? null, url: data.shop?.url ?? null },
        });
    });
    server.registerResource("items", "base://items", {
        title: "商品一覧（軽量）",
        description: "現在のプロファイルの商品一覧（最大100件、説明文・画像等を落とした軽量版、読み取りのみ）。必要なスコープ: items.read。",
        mimeType: "application/json",
    }, async (uri) => {
        const items = await client.get("/api/items", { limit: 100, offset: 0 });
        return resourceJson(uri.href, {
            resource: "base://items", active_profile: activeProfile, mock_mode: mockMode,
            items: compactValue(items),
        });
    });
    server.registerResource("categories", "base://categories", {
        title: "カテゴリ一覧",
        description: "現在のプロファイルのカテゴリ一覧（読み取りのみ）。必要なスコープ: items.read。",
        mimeType: "application/json",
    }, async (uri) => {
        const categories = await client.get("/api/item_categories");
        return resourceJson(uri.href, {
            resource: "base://categories", active_profile: activeProfile, mock_mode: mockMode, categories,
        });
    });
    server.registerResource("item", new ResourceTemplate("base://items/{item_id}", { list: undefined }), {
        title: "商品詳細（軽量）",
        description: "商品ID指定の商品詳細（軽量版、読み取りのみ）。例: base://items/101。必要なスコープ: items.read。",
        mimeType: "application/json",
    }, async (uri, variables) => {
        const itemId = String(variables.item_id ?? "");
        if (!/^\d+$/.test(itemId))
            throw new Error(`item_id が不正です: "${itemId}"。数字の商品IDを指定してください。`);
        const item = await client.get(`/api/items/${itemId}`);
        return resourceJson(uri.href, {
            resource: `base://items/${itemId}`, active_profile: activeProfile, mock_mode: mockMode,
            item: compactValue(item),
        });
    });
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
//# sourceMappingURL=server.js.map