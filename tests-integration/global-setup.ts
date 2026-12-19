import { downloadAndUnzipVSCode } from "@vscode/test-electron/out/download";
import fs from "fs";
import path from "path";

const vscodePathFile = path.join(__dirname, ".vscode-path");
const vscodeVersionFile = path.join(__dirname, "vscode-version.json");
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

type VscodeInfo = {
  version: string;
  path: string;
};

function readVscodeVersion(): string {
  return (JSON.parse(fs.readFileSync(vscodeVersionFile, "utf-8")) as { version: string }).version;
}

function readVscodeInfo(): VscodeInfo | undefined {
  if (!fs.existsSync(vscodePathFile)) {
    return undefined;
  }
  const stats = fs.statSync(vscodePathFile);
  if (Date.now() - stats.mtimeMs > MAX_AGE_MS) {
    return undefined;
  }
  try {
    const info = JSON.parse(fs.readFileSync(vscodePathFile, "utf-8")) as Partial<VscodeInfo>;
    if (typeof info.version !== "string" || typeof info.path !== "string") {
      return undefined;
    }
    return { version: info.version, path: info.path };
  } catch {
    return undefined;
  }
}

export default async () => {
  const version = readVscodeVersion();
  const info = readVscodeInfo();
  if (info && info.version === version && fs.existsSync(info.path)) {
    console.log(`Using existing vscode binary: ${info.path}`);
    return;
  }
  const vscodePath = await downloadAndUnzipVSCode(version);
  await fs.promises.writeFile(vscodePathFile, JSON.stringify({ version, path: vscodePath }));
};

export function getVscodePath(): string {
  const info = JSON.parse(fs.readFileSync(vscodePathFile, "utf-8")) as VscodeInfo;
  return info.path;
}
