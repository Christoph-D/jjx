/* eslint-disable @typescript-eslint/no-floating-promises */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TIMELINE_SCHEMES } from "../constants";

describe("Timeline schemes Test Suite", () => {
  it("covers workspace files, files at a revision, and remote windows", () => {
    // VS Code asks a provider only for URIs of the schemes it registered for, and remote
    // (vscode-server) windows address files as `vscode-remote` on the workbench side.
    assert.ok(TIMELINE_SCHEMES.includes("file"));
    assert.ok(TIMELINE_SCHEMES.includes("jj"));
    assert.ok(TIMELINE_SCHEMES.includes("vscode-remote"));
  });
});
