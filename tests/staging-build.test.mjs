import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("staging build gives app assets build-specific URLs", () => {
  const buildId = "cbad872-test";
  const output = mkdtempSync(path.join(os.tmpdir(), "malimali-staging-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        path.resolve("scripts/build-staging.mjs"),
        output,
        buildId,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);

    const index = readFileSync(path.join(output, "index.html"), "utf8");
    const main = readFileSync(path.join(output, "js/main.js"), "utf8");
    const shell = readFileSync(
      path.join(output, "js/app/shell.js"),
      "utf8",
    );
    const features = readFileSync(
      path.join(output, "js/app/features.js"),
      "utf8",
    );

    assert.match(index, new RegExp(`src="js/main\\.js\\?build=${buildId}"`));
    assert.match(index, new RegExp(`href="app\\.css\\?build=${buildId}"`));
    assert.doesNotMatch(index, /firestore\.googleapis\.com/);
    assert.doesNotMatch(index, /identitytoolkit\.googleapis\.com/);
    assert.match(
      main,
      new RegExp(`import "\\./ui/actions\\.js\\?build=${buildId}"`),
    );
    assert.match(
      features,
      new RegExp(`import "\\.\\./core/firebase-projects\\.js\\?build=${buildId}"`),
    );
    assert.match(
      shell,
      new RegExp(`fetchFragment\\("Inventory/stocklist\\.html\\?build=${buildId}"\\)`),
    );
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
