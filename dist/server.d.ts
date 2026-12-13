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
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BaseClient } from "./client.js";
import { type ToolProfileSelection } from "./tool-profiles.js";
import { type AuditLogFn } from "./dangerous.js";
export declare const SERVER_NAME = "base-mcp-jp";
export declare const SERVER_VERSION = "0.11.0";
export interface ServerOptions {
    /** 多店舗用にトークンからクライアントを作る工場（テスト時に差し替える）。 */
    clientFactory?: (token: string) => BaseClient;
    /** 危険操作の監査ログ出力先（テスト用差し替え）。 */
    auditLog?: AuditLogFn;
    /** --mock モードか（#49）。モックであることを診断・プロファイル一覧に明示する。 */
    mock?: boolean;
    /** 業務別ツールプロファイル＆Read-Only安全モード（#53）。 */
    toolProfile?: ToolProfileSelection;
    /** PII自動マスキングモード（#54）。UNMASK許可より優先される。 */
    maskPii?: boolean;
}
export declare function createServer(initialClient: BaseClient, options?: ServerOptions): McpServer;
