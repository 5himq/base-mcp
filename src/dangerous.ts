/**
* 危険操作（削除・公開切替・キャンセル・発送・個人情報更新）の安全装置。
*
* 設計は docs/design-dangerous-ops.md が正本。要点:
* - グループ別フラグ＋書き込みマスターの両方が有効なときだけ実行できる
* - confirm:true に加え confirm_target_id の完全一致が必須
* - 監査ログには時刻・ツール名・グループ・対象ID・結果のみを残す
* （個人情報・トークン・リクエスト本文は一切含めない）
*/

import { appendFileSync} from "node:fs";

export type DangerGroup = "delete" | "publish" | "dispatch_cancel" | "order_personal_update";

export const DANGER_GROUP_ENV: Record<DangerGroup, string> = {
delete: "BASE_MCP_ENABLE_DELETE",
publish: "BASE_MCP_ENABLE_PUBLISH",
dispatch_cancel: "BASE_MCP_ENABLE_DISPATCH_CANCEL",
order_personal_update: "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE",
};

export const DANGER_GROUP_LABEL: Record<DangerGroup, string> = {
delete: "削除系",
publish: "公開切替",
dispatch_cancel: "キャンセル・発送",
order_personal_update: "個人情報更新",
};

export interface AuditEntry {
ts: string;
tool: string;
group: DangerGroup;
target_id: string;
result: "executed" | "executed_no_body" | "failed";
}

export type AuditLogFn = (entry: AuditEntry) => void;

/** 既定の監査ログ出力。BASE_MCP_AUDIT_LOG があればファイルへ追記、無ければ標準エラー。 */
export function defaultAuditLog(entry: AuditEntry): void {
const line = JSON.stringify(entry);
const path = process.env.BASE_MCP_AUDIT_LOG;
if (path) {
try {
appendFileSync(path, `${line}\n`, "utf8");
return;
} catch {
// ファイルへ書けない場合は標準エラーへ落とす（監査記録自体は失わない）。
}
}
console.error(`[base-mcp-jp audit] ${line}`);
}

/**
* 実行可否の判定。実行できない場合は理由文を返す。実行できる場合は null。
* dry-run（confirm なし）は呼び出し側で先に処理する想定で、ここでは
* フラグと対象ID一致だけを見る。
*/
export function dangerGate(
group: DangerGroup,
writeEnabled: boolean,
env: NodeJS.ProcessEnv,
targetId: string,
confirmTargetId: string | undefined,
): string | null {
const envName = DANGER_GROUP_ENV[group];
if (!writeEnabled || env[envName]!== "1") {
return (
`実行しませんでした。${DANGER_GROUP_LABEL[group]}は既定で無効です。` +
`実行するには環境変数 BASE_MCP_ENABLE_WRITE=1 と ${envName}=1 の両方を設定してください。`
);
}
if (confirmTargetId === undefined || confirmTargetId!== targetId) {
return (
`実行しませんでした。対象IDの明示一致確認が必要です。` +
`confirm_target_id に "${targetId}" を正確に指定してください` +
`（現在: ${confirmTargetId === undefined? "未指定": `"${confirmTargetId}"`}）。`
);
}
return null;
}
