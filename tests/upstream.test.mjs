import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("un asset truncado o alterado se rechaza antes de extraer", (context) => {
  const root = mkdtempSync(join(tmpdir(), "termuxoc-upstream-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const candidate = JSON.parse(readFileSync(new URL("../manifests/upstream-v2.4.2.json", import.meta.url)));
  const fixture = join(root, candidate.asset.name);
  const verifier = fileURLToPath(new URL("../tools/verify-upstream.mjs", import.meta.url));
  writeFileSync(fixture, "x");

  for (const [name, bytes, error] of [
    ["truncado", 1, /Tamaño inesperado/],
    ["alterado", candidate.asset.bytes, /SHA-256 inesperado/],
  ]) {
    truncateSync(fixture, bytes);
    const output = join(root, name);
    const result = spawnSync(process.execPath, [verifier, output, root], {
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, error);
    assert.deepEqual(readdirSync(output), []);
  }
});
