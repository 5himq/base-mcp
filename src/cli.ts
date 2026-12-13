/**
 * CLI引数の厳密な解析（#91）。
 * 未知の引数は黙って無視せず起動エラーにする（fail-closed）。
 * タイプミスで安全モード（--readonly 等）が無効のまま起動する事故を防ぐ。
 */

export interface CliOptions {
  help: boolean;
  version: boolean;
  mock: boolean;
  readonly: boolean;
  maskPii: boolean;
  webhookReceiver: boolean;
  webhookPort?: number;
  profile?: string;
  schedulerFile?: string;
  doctor: boolean;
  printConfig?: string;
  verifyAudit?: string;
  selfTest: boolean;
}

const VALUE_FLAGS = ["--profile", "--webhook-port", "--scheduler", "--print-config", "--verify-audit"] as const;

export function parseCliArgs(argv: string[]): CliOptions {
  const out: CliOptions = {
    help: false, version: false, mock: false, readonly: false,
    maskPii: false, webhookReceiver: false, doctor: false, selfTest: false,
  };
  const seenFlags=new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const inlineValue = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const takeValue = (): string => {
      if (inlineValue !== undefined) { if(inlineValue==="") throw new Error(`${flag} には値が必要です（空値は不可）。`); return inlineValue; }
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`${flag} には値が必要です（例: ${flag}=<値>）。`);
      }
      return next;
    };
    if((VALUE_FLAGS as readonly string[]).includes(flag)){if(seenFlags.has(flag))throw new Error(`${flag} が重複しています。`);seenFlags.add(flag);}
    switch (flag) {
      case "--help":
      case "-h":
        out.help = true;
        break;
      case "--version":
      case "-v":
        out.version = true;
        break;
      case "--mock":
        out.mock = true;
        break;
      case "--readonly":
        out.readonly = true;
        break;
      case "--mask-pii":
        out.maskPii = true;
        break;
      case "--webhook-receiver":
        out.webhookReceiver = true;
        break;
      case "--profile":
        out.profile = takeValue();
        break;
      case "--webhook-port": {
        const pv=takeValue(); if(!/^\d+$/.test(pv)) throw new Error("--webhook-port は整数で指定してください。"); const port = Number(pv);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error("--webhook-port は 1〜65535 の整数で指定してください。");
        }
        out.webhookPort = port;
        break;
      }
      case "--scheduler":
        out.schedulerFile = takeValue();
        break;
      case "--doctor":
        out.doctor = true;
        break;
      case "--print-config": {
        const v = takeValue();
        if (!["claude-desktop","cursor","vscode","generic","codex","gemini-cli","cline","windsurf"].includes(v)) throw new Error("--print-config は claude-desktop / cursor / vscode / generic / codex / gemini-cli / cline / windsurf のいずれかで指定してください。");
        out.printConfig = v;
        break;
      }
      case "--self-test":
        out.selfTest = true;
        break;
      case "--verify-audit":
        out.verifyAudit = takeValue();
        break;
      default:
        throw new Error(
          `未知のCLI引数です: ${arg}。指定できるのは --mock / --profile=<名前> / --readonly / ` +
          "--mask-pii / --webhook-receiver / --webhook-port=<番号> / --scheduler=<設定JSON> / --doctor / --print-config=<クライアント> / --self-test / --verify-audit=<ファイル> / --help / --version です。",
        );
    }
    if (inlineValue !== undefined && !(VALUE_FLAGS as readonly string[]).includes(flag)) {
      throw new Error(`${flag} は値を取りません: ${arg}`);
    }
  }
  if(out.webhookPort!==undefined&&!out.webhookReceiver) throw new Error("--webhook-port は --webhook-receiver と併用してください。");
  return out;
}
