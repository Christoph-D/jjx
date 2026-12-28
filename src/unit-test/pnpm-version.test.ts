/* eslint-disable @typescript-eslint/no-floating-promises */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

function readRepoFile(relativePath: string): string {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
}

describe("pnpm version pins", () => {
  it("pins the same pnpm version in package.json and the devcontainer Dockerfile", () => {
    const { packageManager } = JSON.parse(readRepoFile("package.json")) as { packageManager?: string };
    const dockerfile = readRepoFile(".devcontainer/Dockerfile").replace(/^#.*$/gm, "");

    const packageManagerVersion = /^pnpm@([^+\s]+)/.exec(packageManager ?? "")?.[1];
    const dockerfileVersion = /\bPNPM_VERSION=["']?([^"'\s]+)/.exec(dockerfile)?.[1];

    assert.ok(packageManagerVersion, 'package.json must set "packageManager" to "pnpm@<version>"');
    assert.ok(dockerfileVersion, ".devcontainer/Dockerfile must pass PNPM_VERSION=<version> to the pnpm installer");
    assert.equal(dockerfileVersion, packageManagerVersion);
  });
});
