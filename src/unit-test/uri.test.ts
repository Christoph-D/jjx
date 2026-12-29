/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Uri } from "vscode";
import { toFsPath } from "../uri";

describe("toFsPath Test Suite", () => {
  it("returns uri.fsPath for file URIs", () => {
    const uri = {
      scheme: "file",
      authority: "server",
      path: "/share/file",
      fsPath: "\\\\server\\share\\file",
    } as unknown as Uri;
    assert.equal(toFsPath(uri), "\\\\server\\share\\file");
  });

  it("returns uri.fsPath for jj URIs without an authority", () => {
    const uri = { scheme: "jj", authority: "", path: "/repo/file", fsPath: "/repo/file" } as unknown as Uri;
    assert.equal(toFsPath(uri), "/repo/file");
  });
});
