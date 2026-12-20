/* eslint-disable @typescript-eslint/no-floating-promises */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import type { Disposable } from "vscode";
import { TIMELINE_SCHEMES } from "../constants";
import type { ExtensionState } from "../extension-state";
import { timelineProviderRegistrations } from "./vscode-mock";

// `src/timeline.ts` imports the `vscode` module, which only exists inside VS Code. Serve it from the mock instead.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "vscode") {
      return { url: new URL("./vscode-mock.ts", import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

describe("Timeline schemes Test Suite", () => {
  it("registers the provider for exactly TIMELINE_SCHEMES", async () => {
    const subscriptions: Disposable[] = [];
    const state = {
      context: { subscriptions },
      workspaceSCM: { onDidRepoUpdate: () => ({ dispose() {} }) },
    } as unknown as ExtensionState;
    const { registerTimeline } = await import("../timeline");

    registerTimeline(state);

    assert.deepEqual(
      timelineProviderRegistrations.map(({ schemes }) => schemes),
      [TIMELINE_SCHEMES],
    );
  });
});
