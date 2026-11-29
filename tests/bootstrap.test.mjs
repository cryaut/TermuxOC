import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("el detector exige que el proceso y los paquetes sean ARM64", () => {
  const result = spawnSync(process.env.TERMUXOC_TEST_BASH ?? "bash", ["tests/platform-batch.sh"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    input: [
      ["android", 10123, "fdroid", "aarch64", "arm64-v8a", "aarch64", "aarch64", 34, 4096],
      ["android", 10123, "fdroid", "aarch64", "arm64-v8a", "aarch64", "arm", 34, 4096],
    ].map((row) => row.join("\t") + "\n").join(""),
    encoding: "utf8",
    timeout: 5_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["OK", "ERR_ABI"]);
});

test("el bootstrap rechaza el host sin escribir en sus destinos", (context) => {
  const root = mkdtempSync(join(tmpdir(), "termuxoc-bootstrap-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const prefix = join(root, "prefix");
  mkdirSync(home);
  mkdirSync(join(prefix, "bin"), { recursive: true });
  const foreignEntry = join(prefix, "bin", "oc-termux");
  writeFileSync(foreignEntry, "entrada ajena\n");
  cpSync(fileURLToPath(new URL("../install.sh", import.meta.url)), join(root, "install.sh"));
  cpSync(fileURLToPath(new URL("../install", import.meta.url)), join(root, "install"), { recursive: true });
  cpSync(fileURLToPath(new URL("../launcher", import.meta.url)), join(root, "launcher"), { recursive: true });
  const before = readdirSync(root, { recursive: true }).sort();

  const invokeFile = (script, ...args) => {
    const result = spawnSync(process.env.TERMUXOC_TEST_BASH ?? "bash", [script, ...args], {
      cwd: root,
      env: { ...process.env, HOME: home, PREFIX: prefix, TERMUX_APK_RELEASE: "F_DROID", oc_api: "35" },
      encoding: "utf8",
      timeout: 5_000,
    });
    assert.ifError(result.error);
    return result;
  };
  const invoke = (...args) => invokeFile("install.sh", ...args);
  const help = invoke("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Uso:/);
  const plan = invoke("--plan");
  assert.equal(plan.status, 3, plan.stderr);
  assert.match(plan.stdout, /ERR_HOST/);
  assert.ok(!plan.stdout.includes(root));
  const invalid = invoke("--plan", "--with-deps");
  assert.equal(invalid.status, 2, invalid.stderr);
  assert.match(invalid.stderr, /Uso:/);
  assert.equal(invoke().status, 4);
  assert.equal(invoke("--with-deps").status, 4);
  const doctor = invokeFile("launcher/oc-termux", "doctor", "--json");
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.deepEqual(JSON.parse(doctor.stdout), {
    platform: "unsupported", reason: "ERR_HOST", apkChannel: "unknown", api: null, pageBytes: null,
    abi: { kernel: null, android: null, packages: null, process: null }, distribution: "BLOCKED",
  });
  assert.ok(!doctor.stdout.includes(root));
  for (const action of ["update", "rollback", "uninstall"]) {
    const lifecycle = invokeFile("launcher/oc-termux", action);
    assert.equal(lifecycle.status, 3, lifecycle.stderr);
    assert.match(lifecycle.stderr, /ERR_HOST/);
  }
  assert.deepEqual(readdirSync(root, { recursive: true }).sort(), before);
  assert.equal(readFileSync(foreignEntry, "utf8"), "entrada ajena\n");
});
