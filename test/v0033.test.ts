import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultAuditLog, verifyAuditChain, auditFileHealthy } from "../src/dangerous.js";

describe("v0.0.33 監査ログ", () => {
  it("末尾切り捨てをアンカーで検知する", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-"));
    const path = join(dir, "audit.log");
    process.env.BASE_MCP_AUDIT_LOG = path;
    const e = { ts: "2026-12-13T00:00:00Z", tool: "delete_item", group: "delete" as const, target_id: "1", result: "intent" as const };
    defaultAuditLog(e); defaultAuditLog({ ...e, result: "executed" });
    expect(verifyAuditChain(path).ok).toBe(true);
    const lines = readFileSync(path, "utf8").trim().split("\n");
    writeFileSync(path, lines[0] + "\n");
    expect(verifyAuditChain(path).ok).toBe(false);
    expect(auditFileHealthy(path)).toBe(false);
    delete process.env.BASE_MCP_AUDIT_LOG;
  });
});
