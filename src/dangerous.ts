/**
 * 危険操作（削除・公開切替・キャンセル・発送・個人情報更新）の安全装置。
 *
 * 設計は docs/design-dangerous-ops.md が正本。要点:
 * - グループ別フラグ＋書き込みマスターの両方が有効なときだけ実行できる
 * - confirm:true に加え confirm_target_id の完全一致が必須
 * - 監査ログには時刻・ツール名・グループ・対象ID・結果のみを残す
 *   （個人情報・トークン・リクエスト本文は一切含めない）
 * - 監査証跡は不変（#60）: ファイル追記時は連番 seq と前行ハッシュ prev_hash を
 *   含むハッシュチェーンにし、後からの書き換え・削除・並び替えを
 *   verifyAuditChain() で検知できる。追記専用であり、既存行は書き換えない。
 */

import { envFlag } from "./env.js";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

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

/** チェーン付き監査行（ファイル保存形式）。 */
export interface ChainedAuditEntry extends AuditEntry {
  seq: number;
  prev_hash: string;
  hash: string;
}

export type AuditLogFn = (entry: AuditEntry) => void;

const GENESIS_HASH = "0".repeat(64);

function canonical(entry: AuditEntry, seq: number, prevHash: string): string {
  return [seq, prevHash, entry.ts, entry.tool, entry.group, entry.target_id, entry.result].join("|");
}

export function auditHash(entry: AuditEntry, seq: number, prevHash: string): string {
  return createHash("sha256").update(canonical(entry, seq, prevHash), "utf8").digest("hex");
}

function readChainTail(path: string): { seq: number; hash: string } {
  if (!existsSync(path)) return { seq: 0, hash: GENESIS_HASH };
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { seq: 0, hash: GENESIS_HASH };
  const last = JSON.parse(lines[lines.length - 1]) as Partial<ChainedAuditEntry>;
  return {
    seq: typeof last.seq === "number" ? last.seq : lines.length,
    hash: typeof last.hash === "string" ? last.hash : GENESIS_HASH,
  };
}

/**
 * 監査ファイルのチェーンを検証する。書き換え・削除・並び替え・連番の飛びを検知する。
 * 旧形式（チェーンなし）の行が混ざる場合はその行で不合格とする。
 */
export function verifyAuditChain(path: string): { ok: boolean; entries: number; error?: string } {
  if (!existsSync(path)) return { ok: true, entries: 0 };
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim().length > 0);
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < lines.length; i++) {
    let row: ChainedAuditEntry;
    try {
      row = JSON.parse(lines[i]) as ChainedAuditEntry;
    } catch {
      return { ok: false, entries: lines.length, error: `${i + 1}行目がJSONとして読めません` };
    }
    if (row.seq !== i + 1) return { ok: false, entries: lines.length, error: `${i + 1}行目の連番が不正です（seq=${row.seq}）` };
    if (row.prev_hash !== prevHash) return { ok: false, entries: lines.length, error: `${i + 1}行目のprev_hashが前行と一致しません` };
    if (row.hash !== auditHash(row, row.seq, row.prev_hash)) {
      return { ok: false, entries: lines.length, error: `${i + 1}行目のハッシュが一致しません（書き換えの疑い）` };
    }
    prevHash = row.hash;
  }
  return { ok: true, entries: lines.length };
}

/**
 * 既定の監査ログ出力。BASE_MCP_AUDIT_LOG があればハッシュチェーン付きで
 * ファイルへ追記のみ行い、無ければ標準エラーへ出す（チェーンなし）。
 * ファイルへ書けない場合は標準エラーへ落とす（監査記録自体は失わない）。
 */
export function defaultAuditLog(entry: AuditEntry): void {
  const path = process.env.BASE_MCP_AUDIT_LOG;
  if (path) {
    try {
      const tail = readChainTail(path);
      const seq = tail.seq + 1;
      const chained: ChainedAuditEntry = {
        ...entry,
        seq,
        prev_hash: tail.hash,
        hash: auditHash(entry, seq, tail.hash),
      };
      appendFileSync(path, `${JSON.stringify(chained)}\n`, "utf8");
      return;
    } catch {
      // ファイルへ書けない場合は標準エラーへ落とす。
    }
  }
  console.error(`[base-mcp-jp audit] ${JSON.stringify(entry)}`);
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
  if (!writeEnabled || !envFlag(env[envName])) {
    return (
      `実行しませんでした。${DANGER_GROUP_LABEL[group]}は既定で無効です。` +
      `実行するには環境変数 BASE_MCP_ENABLE_WRITE=1 と ${envName}=1 の両方を設定してください。`
    );
  }
  if (confirmTargetId === undefined || confirmTargetId !== targetId) {
    return (
      `実行しませんでした。対象IDの明示一致確認が必要です。` +
      `confirm_target_id に "${targetId}" を正確に指定してください` +
      `（現在: ${confirmTargetId === undefined ? "未指定" : `"${confirmTargetId}"`}）。`
    );
  }
  return null;
}
