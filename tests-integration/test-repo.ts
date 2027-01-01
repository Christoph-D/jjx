import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { generateTemplate, type TemplateFields, LOG_TEMPLATE } from "../src/template-builder.js";
import type { LogEntry } from "../src/types.js";

export interface JJCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface JJCommandOutput {
  stdout: string;
  stderr: string;
}

export interface BookmarkInfo {
  name: string;
  description: string | null;
}

export interface TagInfo {
  name: string;
  description: string | null;
}

const BOOKMARK_FIELDS: TemplateFields = {
  name: { type: "string", expr: "self.name()" },
  description: {
    type: "raw",
    expr: 'if(self.normal_target(), self.normal_target().description().escape_json(), "null")',
  },
};
const BOOKMARK_TEMPLATE = generateTemplate(BOOKMARK_FIELDS);

const TAG_FIELDS: TemplateFields = {
  name: { type: "string", expr: "self.name()" },
  description: {
    type: "raw",
    expr: 'if(self.normal_target(), self.normal_target().description().escape_json(), "null")',
  },
};
const TAG_TEMPLATE = generateTemplate(TAG_FIELDS);

function isTransientLockError(stderr: string): boolean {
  return (
    /lock/i.test(stderr) ||
    /Access is denied/i.test(stderr) ||
    // On Windows, when the extension's background poll snapshots the working
    // copy concurrently with a test-initiated `jj` command, the file system may
    // briefly expose an interim state where `.jj/working_copy/type` does not
    // exist, producing the errors below. They are transient and a retry
    // succeeds once the snapshot swap completes.
    /broken or inaccessible/i.test(stderr) ||
    /Failed to read working copy backend type/i.test(stderr) ||
    /system cannot find the file specified/i.test(stderr) ||
    /cannot access the file/i.test(stderr) ||
    /being used by another process/i.test(stderr) ||
    /os error (2|5|32|33|1224)\b/i.test(stderr) ||
    (/working_copy/i.test(stderr) && /os error 2/i.test(stderr)) ||
    // On the Windows CI runner, jj invocations intermittently exit non-zero
    // with no output at all under heavy load.
    (process.platform === "win32" && stderr.length === 0)
  );
}

export class TestRepo {
  static userName: string | null = "Test User";
  static userEmail: string | null = "test@example.com";

  public readonly jjPath: string;

  constructor(
    public readonly repoPath: string,
    jjPath?: string,
  ) {
    this.jjPath = jjPath ?? process.env.JJ_PATH ?? "jj";
  }

  async commit(message: string): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const before = await this.getChangeId("@");
      const result = await this.runJjCommandOnce(["commit", "-m", message]);
      if (result.exitCode === 0) {
        return await this.getChangeId("@-");
      }
      const committed = await this.getChangeId("@-").catch(() => undefined);
      if (before !== undefined && committed === before) {
        return committed;
      }
      const transient = process.platform === "win32" || isTransientLockError(result.stderr);
      if (attempt >= 7 || !transient) {
        throw new Error(
          `jj commit -m ${message} failed in ${this.repoPath} with exit code ${result.exitCode}:\n\n` +
            `stdout:\n${result.stdout}\n\nstderr:\n${result.stderr}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }

  private async getChangeId(rev: string): Promise<string> {
    const result = await this.jjCommand(["--ignore-working-copy", "log", "-r", rev, "--no-graph", "-T", "change_id"]);
    return result.stdout.trim();
  }

  async log(rev: string = "all()"): Promise<LogEntry[]> {
    const result = await this.jjCommand(["log", "-r", rev, "-T", LOG_TEMPLATE]);
    const output = result.stdout;

    if (!output.trim()) {
      return [];
    }

    const entries: LogEntry[] = [];
    for (const line of output.trim().split("\n")) {
      const jsonStart = line.indexOf("{");
      if (jsonStart === -1) {
        continue;
      }
      entries.push(JSON.parse(line.slice(jsonStart)) as LogEntry);
    }
    return entries;
  }

  async writeFile(relativePath: string, content: string): Promise<void> {
    const fullPath = path.join(this.repoPath, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content);
  }

  async readFile(relativePath: string): Promise<string> {
    const fullPath = path.join(this.repoPath, relativePath);
    try {
      return await fs.readFile(fullPath, "utf-8");
    } catch {
      throw new Error(`Failed to read file: ${relativePath}`);
    }
  }

  async deleteFile(relativePath: string): Promise<void> {
    const fullPath = path.join(this.repoPath, relativePath);
    await fs.unlink(fullPath);
  }

  async createSymlink(relativePath: string, target: string): Promise<void> {
    const fullPath = path.join(this.repoPath, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.symlink(target, fullPath);
  }

  async commitFile(relativePath: string, content: string, message: string): Promise<string> {
    await this.writeFile(relativePath, content);
    return this.commit(message);
  }

  async hasRemoteBookmark(name: string, remote: string): Promise<boolean> {
    const result = await this.jjCommand([
      "bookmark",
      "list",
      "--remote",
      remote,
      "-T",
      'self.name() ++ if(self.remote(), "@" ++ self.remote(), "") ++ "\\n"',
    ]);
    return result.stdout.includes(`${name}@${remote}`);
  }

  async getBookmark(name: string): Promise<BookmarkInfo | undefined> {
    const result = await this.jjCommand(["bookmark", "list", "-T", BOOKMARK_TEMPLATE]);
    const bookmarks: BookmarkInfo[] = result.stdout
      .trim()
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => {
        const b = JSON.parse(line) as BookmarkInfo;
        if (b.description !== null) {
          b.description = b.description.replace(/\n$/, "");
        }
        return b;
      });
    return bookmarks.find((b) => b.name === name);
  }

  async getTag(name: string): Promise<TagInfo | undefined> {
    const result = await this.jjCommand(["tag", "list", "-T", TAG_TEMPLATE]);
    const tags: TagInfo[] = result.stdout
      .trim()
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => {
        const t = JSON.parse(line) as TagInfo;
        if (t.description !== null) {
          t.description = t.description.replace(/\n$/, "");
        }
        return t;
      });
    return tags.find((t) => t.name === name);
  }

  async createTag(name: string, revision: string = "@"): Promise<JJCommandOutput> {
    return this.jjCommand(["tag", "set", "-r", revision, name]);
  }

  async jjCommand(args: string[]): Promise<JJCommandOutput> {
    const result = await this.runJjCommand(args, false);
    return { stdout: result.stdout, stderr: result.stderr };
  }

  async tryJjCommand(args: string[]): Promise<JJCommandResult> {
    return this.runJjCommand(args, true);
  }

  private async runJjCommandOnce(args: string[]): Promise<JJCommandResult> {
    let config: string[] = [];
    if (TestRepo.userName && TestRepo.userEmail) {
      config = ["--config", `user.name=${TestRepo.userName}`, "--config", `user.email=${TestRepo.userEmail}`];
    }
    const fullArgs = config.concat(args);
    const raw = await new Promise<{
      stdout: string;
      stderr: string;
      exitCode: number;
      spawnError: string;
    }>((resolve) => {
      execFile(this.jjPath, fullArgs, { cwd: this.repoPath, timeout: 30000 }, (error, stdout, stderr) => {
        const stderrText = stderr?.toString() ?? "";
        resolve({
          stdout: stdout?.toString() ?? "",
          stderr: stderrText,
          exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          spawnError: error?.message ?? "",
        });
      });
    });
    return {
      stdout: raw.stdout,
      stderr: raw.stderr.length > 0 ? raw.stderr : raw.spawnError,
      exitCode: raw.exitCode,
    };
  }

  private async runJjCommand(args: string[], allowFailure: boolean): Promise<JJCommandResult> {
    const maxAttempts = 8;
    for (let attempt = 0; ; attempt++) {
      const result = await this.runJjCommandOnce(args);
      if (result.exitCode !== 0 && allowFailure) {
        return result;
      }
      const transient = process.platform === "win32" || isTransientLockError(result.stderr);
      if (result.exitCode === 0 || attempt >= maxAttempts - 1 || !transient) {
        if (result.exitCode !== 0) {
          throw new Error(
            `jj ${args.join(" ")} failed in ${this.repoPath} with exit code ${result.exitCode}:\n\n` +
              `stdout:\n${result.stdout}\n\nstderr:\n${result.stderr}`,
          );
        }
        return result;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
}

export function getParents(logEntries: LogEntry[], description: string): string[] {
  const entry =
    description === "@"
      ? logEntries.find((e) => e.current_working_copy)
      : logEntries.find((e) => e.description.trim() === description);
  if (!entry) {
    throw new Error(`Commit with description "${description}" not found`);
  }
  return entry.parents.map((parent) => {
    const parentEntry = logEntries.find((e) => e.change_id === parent.change_id);
    if (!parentEntry) {
      throw new Error(`Parent commit with change_id "${parent.change_id}" not found`);
    }
    if (parentEntry.current_working_copy) {
      return "@";
    }
    return parentEntry.description.trim();
  });
}

export interface NewTestRepoOptions {
  // When true, force a colocated repo (top-level `.git` alongside `.jj`) via
  // `jj git init --colocate`. When false, force a non-colocated, git-backed jj
  // repo store (no top-level `.git`) via `jj git init --no-colocate`. When
  // undefined, use `jj git init`'s default.
  colocate?: boolean;
  // Path to the jj binary used for this repo's invocations. Defaults to
  // `process.env.JJ_PATH` or "jj".
  jjPath?: string;
}

export async function newTestRepo(repoPath: string, options: NewTestRepoOptions = {}): Promise<TestRepo> {
  const repo = new TestRepo(repoPath, options.jjPath);
  await fs.mkdir(repoPath, { recursive: true });
  const initArgs = ["git", "init"];
  if (options.colocate === true) {
    initArgs.push("--colocate");
  } else if (options.colocate === false) {
    initArgs.push("--no-colocate");
  }

  const maxAttempts = 3;
  let lastResult: JJCommandResult | undefined;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    lastResult = await repo.tryJjCommand(initArgs);
    let jjExists: boolean;
    try {
      await fs.access(path.join(repoPath, ".jj"));
      jjExists = true;
    } catch {
      jjExists = false;
    }
    if (lastResult.exitCode === 0 && jjExists) {
      return repo;
    }
    if (jjExists) {
      await fs.rm(path.join(repoPath, ".jj"), { recursive: true, force: true });
    }
    if (attempt < maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(
    `Failed to initialize jj repository at ${repoPath}: \`jj git init\` exited with code ${lastResult!.exitCode}. ` +
      `stdout=${lastResult!.stdout.trim()} stderr=${lastResult!.stderr.trim()}`,
  );
}
