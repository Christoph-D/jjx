import fs from "fs";
import path from "path";

export type OpStoreDir = { dir: string } | { problem: string };

/**
 * Resolves `<repo dir>/op_store/operations` for the `.jj/repo` at `jjRepoPath`, which in a secondary
 * workspace is a pointer file holding the repo dir relative to the `.jj` directory. Returns `problem`
 * when the directory cannot be resolved.
 */
export function resolveOpStoreDir(jjRepoPath: string): OpStoreDir {
  try {
    const stats = fs.statSync(jjRepoPath);
    const repoDir = stats.isFile()
      ? path.resolve(path.dirname(jjRepoPath), fs.readFileSync(jjRepoPath, "utf-8").trim())
      : jjRepoPath;
    const dir = path.join(repoDir, "op_store/operations");
    return fs.statSync(dir).isDirectory() ? { dir } : { problem: `not a directory: ${dir}` };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : String(e) };
  }
}
