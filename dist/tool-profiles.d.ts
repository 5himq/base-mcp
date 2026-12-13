/**
 * 業務別ツールプロファイル分割＆Read-Only安全モード（#53）。
 *
 * ツール数が増えると、AIの選択ミスとコンテキスト消費が増える。
 * --profile=<名前>（または BASE_MCP_TOOL_PROFILE）で業務に必要な
 * ツールだけを登録し、--readonly（または BASE_MCP_READONLY=1）で
 * 読み取り専用ツールだけに固定できる。
 *
 * 注意: ここでの「プロファイル」はツール集合のことであり、
 * マルチショップの店舗プロファイル（#50、src/profiles.ts）とは別物。
 */
export declare const TOOL_PROFILES: readonly ["all", "readonly", "catalog", "orders", "analytics", "marketing"];
export type ToolProfile = (typeof TOOL_PROFILES)[number];
export interface ToolProfileSelection {
    profile: ToolProfile;
    readonly: boolean;
}
/**
 * CLI引数と環境変数から選択を解決する。
 * 優先順位: CLI > 環境変数 > 既定（all、readonly無効）。
 * 未知のプロファイル名は起動エラーにする（黙って全ツール公開しない）。
 */
export declare function resolveToolProfile(argv: string[], env: Record<string, string | undefined>): ToolProfileSelection;
/**
 * ツールを登録してよいか。
 * - readonly有効時: readOnlyHint のツールだけ（通知送信・店舗切替も除外）。
 * - all: 全て。業務別: 共通＋その業務の集合だけ。
 */
export declare function isToolAllowed(name: string, selection: ToolProfileSelection, annotations?: {
    readOnlyHint?: boolean;
}): boolean;
/** 業務別プロファイルのツール一覧（診断・ドキュメント用）。 */
export declare function profileToolNames(profile: ToolProfile): readonly string[] | null;
