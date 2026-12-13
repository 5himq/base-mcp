/**
 * 危険操作（削除・公開切替・キャンセル・発送・個人情報更新）の安全装置。
 *
 * 設計は docs/design-dangerous-ops.md が正本。要点:
 * - グループ別フラグ＋書き込みマスターの両方が有効なときだけ実行できる
 * - confirm:true に加え confirm_target_id の完全一致が必須
 * - 監査ログには時刻・ツール名・グループ・対象ID・結果のみを残す
 *   （個人情報・トークン・リクエスト本文は一切含めない）
 * - 監査証跡は不変（#60）: ファイル追記時は連番 seq と前行ハッシュ prev_hash を
 *   含むハッシュチェーンにし、後からの書き換え・並び替え・末尾切り捨て（アンカー照合）を
 *   verifyAuditChain() で検知できる。追記専用であり、既存行は書き換えない。
 */

import { envFlag } from "./env.js";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, statSync} from "node:fs"; // #368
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
  result: "executed" | "executed_no_body" | "failed" | "unknown" | "intent";
  profile?: string; // #322 多店舗で対象店舗を特定する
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
  return [seq, prevHash, entry.ts, entry.tool, entry.group, entry.target_id, entry.result, entry.profile ?? ""].join("|"); // #322 旧行はprofile空で互換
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
  if (!existsSync(path)) return { ok: false, entries: 0, error: "監査ログファイルが存在しません" }; // #360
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
  // #314: 末尾アンカー（件数+最終ハッシュ）と照合し、末尾切り捨てを検知する。
  const anchorPath = `${path}.anchor`;
  if (lines.length===0) return { ok: false, entries: 0, error: "監査ログが空です（未初期化または全削除の疑い）" }; // #368
  if (!existsSync(anchorPath)) return { ok: false, entries: lines.length, error: "末尾アンカーがありません（末尾削除・アンカー削除の疑い）" }; // #368
  if (existsSync(anchorPath)) {
    try {
      const anchor = JSON.parse(readFileSync(anchorPath, "utf8")) as { entries?: number; hash?: string };
      if (anchor.entries !== lines.length || anchor.hash !== prevHash) {
        return { ok: false, entries: lines.length, error: "末尾アンカーと一致しません（末尾削除・差し替えの疑い）" };
      }
    } catch {
      return { ok: false, entries: lines.length, error: "末尾アンカーが読めません" };
    }
  }
  return { ok: true, entries: lines.length };
}

/** 監査ファイルが追記可能な状態か（末尾破損でないか）。#315 fail-closed用。 */
export function auditFileHealthy(path: string | undefined): boolean {
  if (!path || !existsSync(path)) return true;
  try { readChainTail(path); return verifyAuditChain(path).ok; } catch { return false; }
}

/**
 * 既定の監査ログ出力。BASE_MCP_AUDIT_LOG があればハッシュチェーン付きで
 * ファイルへ追記のみ行い、無ければ標準エラーへ出す（チェーンなし）。
 * ファイルへ書けない場合は標準エラーへ落とす（監査記録自体は失わない）。
 */
export function defaultAuditLog(entry: AuditEntry): void {
  const path = process.env.BASE_MCP_AUDIT_LOG;
  if (path) {
    // #313: 多重プロセス排他（ロックファイル）。取得できない場合は例外にし、
    // 呼び出し側でfail-closedにする（stderrへ黙って落とさない）。
    const lockPath = `${path}.lock`;
    let fd: number | undefined;
    const deadline = Date.now() + 5000;
    while (fd === undefined) {
      try { fd = openSync(lockPath, "wx"); }
      catch {
        try { const st=statSync(lockPath); if (Date.now()-st.mtimeMs>30_000) { unlinkSync(lockPath); continue; } } catch { continue; } // #388 残留ロック回収
        if (Date.now() > deadline) throw new Error("監査ログのロックを取得できませんでした");
        const until = Date.now() + 10; while (Date.now() < until) { /* spin */ }
      }
    }
    try {
      if (existsSync(path) && readFileSync(path,"utf8").trim().length>0 && !verifyAuditChain(path).ok) throw new Error("監査ログ検証に失敗しました（アンカー欠落・末尾削除の疑い）。追記しません。"); // #368 洗浄防止
      const tail = readChainTail(path); // 破損時は例外（#315）
      const seq = tail.seq + 1;
      const chained: ChainedAuditEntry = {
        ...entry, seq, prev_hash: tail.hash, hash: auditHash(entry, seq, tail.hash),
      };
      appendFileSync(path, `${JSON.stringify(chained)}\n`, "utf8");
      writeFileSync(`${path}.anchor.tmp`, JSON.stringify({ entries: seq, hash: chained.hash }), "utf8"); renameSync(`${path}.anchor.tmp`,`${path}.anchor`); // #314/#368 原子的更新
      return;
    } finally {
      closeSync(fd);
      try { unlinkSync(lockPath); } catch { /* already removed */ }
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
