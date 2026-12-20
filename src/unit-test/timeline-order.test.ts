/* eslint-disable @typescript-eslint/no-floating-promises */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "vscode") {
      return { url: new URL("./vscode-mock.ts", import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

describe("Timeline order Test Suite", () => {
  it("clamps timestamps to strictly decrease in log order", async () => {
    const { monotoneTimestamps } = await import("../timeline");

    const timestamps = monotoneTimestamps([
      { authoredDate: "2026-08-14T21:25:50.000Z", currentWorkingCopy: false },
      { authoredDate: "2026-08-09T16:08:18.000Z", currentWorkingCopy: false },
      { authoredDate: "2026-08-15T23:43:55.000Z", currentWorkingCopy: false },
      { authoredDate: "2026-03-23T21:31:55.000Z", currentWorkingCopy: false },
    ]);

    assert.equal(timestamps[0], Date.parse("2026-08-14T21:25:50.000Z"));
    assert.equal(timestamps[1], Date.parse("2026-08-09T16:08:18.000Z"));
    assert.equal(timestamps[2], Date.parse("2026-08-09T16:08:18.000Z") - 1);
    assert.equal(timestamps[3], Date.parse("2026-03-23T21:31:55.000Z"));
    for (let i = 1; i < timestamps.length; i++) {
      assert.ok(timestamps[i - 1] > timestamps[i]);
    }
  });

  it("keeps the working copy near now when it comes first", async () => {
    const { monotoneTimestamps } = await import("../timeline");

    const before = Date.now();
    const [workingCopy] = monotoneTimestamps([{ authoredDate: "2020-01-01T00:00:00.000Z", currentWorkingCopy: true }]);
    assert.ok(workingCopy >= before && workingCopy <= Date.now());
  });
});
