/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { resolveOpStoreDir } from "../op-store";

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jjx-op-store-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeRepoDir(dir: string): string {
  const repoDir = path.join(dir, ".jj/repo");
  fs.mkdirSync(path.join(repoDir, "op_store/operations"), { recursive: true });
  return repoDir;
}

function makePointerWorkspace(dir: string, pointer: string): string {
  const jjDir = path.join(dir, "secondary/.jj");
  fs.mkdirSync(jjDir, { recursive: true });
  const jjRepoPath = path.join(jjDir, "repo");
  fs.writeFileSync(jjRepoPath, pointer);
  return jjRepoPath;
}

describe("resolveOpStoreDir", () => {
  it("resolves the op store of a workspace whose .jj/repo is the repo directory", () => {
    withTempDir((dir) => {
      const repoDir = makeRepoDir(dir);
      assert.deepStrictEqual(resolveOpStoreDir(repoDir), { dir: path.join(repoDir, "op_store/operations") });
    });
  });

  it("resolves a pointer file relative to the workspace's .jj directory", () => {
    withTempDir((dir) => {
      makeRepoDir(dir);
      const jjRepoPath = makePointerWorkspace(dir, "../../.jj/repo");
      assert.deepStrictEqual(resolveOpStoreDir(jjRepoPath), { dir: path.join(dir, ".jj/repo/op_store/operations") });
    });
  });

  it("ignores surrounding whitespace in a pointer file", () => {
    withTempDir((dir) => {
      makeRepoDir(dir);
      const jjRepoPath = makePointerWorkspace(dir, "../../.jj/repo\n");
      assert.deepStrictEqual(resolveOpStoreDir(jjRepoPath), { dir: path.join(dir, ".jj/repo/op_store/operations") });
    });
  });

  it("resolves an absolute pointer file", () => {
    withTempDir((dir) => {
      const repoDir = makeRepoDir(dir);
      const jjRepoPath = makePointerWorkspace(dir, repoDir);
      assert.deepStrictEqual(resolveOpStoreDir(jjRepoPath), { dir: path.join(repoDir, "op_store/operations") });
    });
  });

  it("reports a missing .jj/repo instead of guessing", () => {
    withTempDir((dir) => {
      const result = resolveOpStoreDir(path.join(dir, "missing/.jj/repo"));
      assert.ok("problem" in result);
      assert.match(result.problem, /ENOENT/);
    });
  });

  it("reports a pointer file whose repo has no op store", () => {
    withTempDir((dir) => {
      const jjRepoPath = makePointerWorkspace(dir, "../../elsewhere/.jj/repo");
      const result = resolveOpStoreDir(jjRepoPath);
      assert.ok("problem" in result);
      assert.match(result.problem, /ENOENT/);
    });
  });

  it("reports an op store path that is not a directory", () => {
    withTempDir((dir) => {
      const repoDir = path.join(dir, ".jj/repo");
      fs.mkdirSync(path.join(repoDir, "op_store"), { recursive: true });
      fs.writeFileSync(path.join(repoDir, "op_store/operations"), "");
      assert.deepStrictEqual(resolveOpStoreDir(repoDir), {
        problem: `not a directory: ${path.join(repoDir, "op_store/operations")}`,
      });
    });
  });
});
