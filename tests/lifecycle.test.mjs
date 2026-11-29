import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PRODUCTION, listSlots, main, readRegistry, runHttpsLifecycle, runLifecycle } from "../install/lifecycle.mjs";
import { labKeys, sha256, writeRelease } from "./lab-fixtures.mjs";

const BASH = process.env.TERMUXOC_TEST_BASH ?? "bash";
const INSTALL_DIR = fileURLToPath(new URL("../install/", import.meta.url));

// The registry needs POSIX modes, flock and sha256sum (Linux CI, Termux). Elsewhere the
// registry-backed tests are skipped with a reason; they are never reported as passed.
function registrySkipReason() {
  if (process.platform === "win32") return "el registro requiere modos POSIX (no Windows)";
  const probe = spawnSync(BASH, ["-c", "command -v flock sha256sum mktemp >/dev/null"], { stdio: "ignore" });
  return probe.status === 0 ? false : "faltan flock, sha256sum o mktemp";
}
const SKIP = registrySkipReason();

function fakeBackend() {
  const calls = [];
  const behavior = { failImport: false, failSmoke: false, during: null, duringSmoke: null };
  // `during` runs between the registry read and the commit, to interleave a competing change.
  const interleave = () => { const hook = behavior.during; behavior.during = null; hook?.(); };
  return {
    calls,
    behavior,
    importArtifact({ artifactPath, destination }) {
      calls.push(["import", sha256(readFileSync(artifactPath))]);
      interleave();
      mkdirSync(join(destination, "guest"), { mode: 0o700 });
      writeFileSync(join(destination, "guest", "marker"), "imported\n");
      if (behavior.failImport) throw new Error("fallo simulado a mitad de la importación");
    },
    smoke(directory) {
      calls.push(["smoke"]);
      interleave();
      behavior.duringSmoke?.(directory);
      return !behavior.failSmoke;
    },
  };
}

function lab(context) {
  const base = mkdtempSync(join(tmpdir(), "termuxoc-life-"));
  context.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "oc-termux");
  const project = join(base, "project");
  mkdirSync(project);
  writeFileSync(join(project, "notes.txt"), "proyecto\n");
  const keys = labKeys();
  const backend = fakeBackend();
  const env = {
    root, trust: { keys: [keys.publicKey], revoked: [] }, backend, source: null, bash: BASH, minFreeBytes: 1 << 20,
  };
  const release = (name, options) => {
    const dir = join(base, "src", name);
    return { dir, ...writeRelease(dir, keys.privateKey, options) };
  };
  const run = (action, source, overrides = {}) => runLifecycle(action, { ...env, ...overrides, source: source ? { dir: source.dir } : null });
  const project_intact = () => assert.equal(readFileSync(join(project, "notes.txt"), "utf8"), "proyecto\n");
  return { base, root, keys, backend, env, release, run, project_intact };
}

function snapshot(root) {
  const entries = {};
  for (const relative of readdirSync(root, { recursive: true }).sort()) {
    const stat = lstatSync(join(root, relative));
    entries[relative] = stat.isFile() ? sha256(readFileSync(join(root, relative))) : stat.isDirectory() ? "dir" : "other";
  }
  return entries;
}

const capture = () => {
  const out = [];
  const err = [];
  return { out: (text) => out.push(text), err: (text) => err.push(text), outs: out, errs: err };
};

test("instalación: verifica antes de importar, activa un slot y conserva el proyecto", { skip: SKIP }, (context) => {
  const t = lab(context);
  const v1 = t.release("v1", { sequence: 1 });
  const result = t.run("install", v1);
  assert.deepEqual([result.ok, result.status, result.previous], [true, "OK", null]);
  assert.match(result.active, /^[0-9a-f]{16}-[A-Za-z0-9]{8}$/);
  assert.ok(result.active.startsWith(v1.manifestSha256.slice(0, 16)));
  const slot = join(t.root, "slots", result.active);
  assert.deepEqual(readdirSync(slot).sort(), ["artifact.bin", "guest", "manifest.json", "manifest.sig", "payload.meta"]);
  assert.equal(sha256(readFileSync(join(slot, "artifact.bin"))), v1.artifactSha256);
  assert.deepEqual(t.backend.calls, [["import", v1.artifactSha256], ["smoke"]]);
  assert.deepEqual(readRegistry(t.root, { bash: BASH }), { active: result.active, previous: null });
  assert.ok(existsSync(join(t.root, "state", "1")));
  assert.deepEqual(readdirSync(join(t.root, "staging")), []);
  assert.equal(t.run("install", v1).status, "ERR_ALREADY_INSTALLED");
  t.project_intact();
});

test("la fuente HTTPS verificada usa el mismo registro y conserva el activo si el cuerpo cambia", { skip: SKIP }, async (context) => {
  const t = lab(context);
  const config = {
    manifestUrl: "https://example.invalid/manifest.json",
    signatureUrl: "https://example.invalid/manifest.sig",
    artifactOrigins: ["https://example.invalid"],
  };
  const transport = (release, alter = false) => ({
    async request(url) {
      const name = url.pathname.slice(1);
      const data = readFileSync(join(release.dir, name));
      if (alter && name === "guest.oci.tar") data[0] ^= 1;
      return Object.assign(Readable.from([data]), { statusCode: 200, headers: {} });
    },
  });
  const v1 = t.release("https-v1");
  const v2 = t.release("https-v2", { sequence: 2 });
  const first = await runHttpsLifecycle("install", config, t.env, transport(v1));
  assert.equal(first.status, "OK");
  const before = snapshot(t.root);
  const failed = await runHttpsLifecycle("update", config, t.env, transport(v2, true));
  assert.equal(failed.status, "ERR_HASH");
  assert.deepEqual(snapshot(t.root), before);
  assert.deepEqual(t.backend.calls, [["import", v1.artifactSha256], ["smoke"]]);
  const update = await runHttpsLifecycle("update", config, t.env, transport(v2));
  assert.equal(update.status, "OK");
  assert.equal(update.previous, first.active);
  assert.deepEqual(readdirSync(join(t.root, "staging")), []);
  t.project_intact();
});

test("manifiestos y artefactos inválidos se rechazan sin importar ni cambiar nada", { skip: SKIP }, (context) => {
  const t = lab(context);
  assert.equal(t.run("install", t.release("v1")).status, "OK");
  const before = snapshot(t.root);
  const calls = t.backend.calls.length;
  const other = labKeys();
  const artifactPath = (release) => join(release.dir, "guest.oci.tar");
  const cases = [
    ["ERR_SIZE", (n) => { const r = t.release(n, { sequence: 2 }); writeFileSync(artifactPath(r), "short"); return r; }],
    ["ERR_SIZE", (n) => { const r = t.release(n, { sequence: 2 }); writeFileSync(artifactPath(r), "synthetic-guest-2 and more"); return r; }],
    ["ERR_HASH", (n) => { const r = t.release(n, { sequence: 2 }); writeFileSync(artifactPath(r), "synthetic-guest-X"); return r; }],
    ["ERR_SIGNATURE", (n) => { const dir = join(t.base, "src", n); writeRelease(dir, other.privateKey, { sequence: 2 }); return { dir }; }],
    ["ERR_MANIFEST_SCHEMA", (n) => t.release(n, { sequence: 2, mutate: (m) => { m.extra = 1; } })],
    ["ERR_MANIFEST_SYNTAX", (n) => t.release(n, { sequence: 2, raw: (x) => x.replace('"channel":"lab"', '"channel":"lab","channel":"lab"') })],
    ["ERR_MANIFEST_PROFILE", (n) => t.release(n, { sequence: 2, mutate: (m) => { m.profiles = ["android-34-arm64"]; } })],
    ["ERR_DOWNGRADE", (n) => t.release(n, { sequence: 1, payload: Buffer.from("otro") })],
    ["ERR_SOURCE", (n) => ({ dir: join(t.base, "src", n) })],
  ];
  cases.forEach(([expected, build], index) => {
    const result = t.run("update", build(`bad${index}`));
    assert.equal(result.status, expected, `${expected} ${result.detail ?? ""}`);
    assert.equal(result.ok, false);
    assert.deepEqual(snapshot(t.root), before, expected);
    assert.equal(t.backend.calls.length, calls, `${expected}: el backend no debe ejecutarse`);
  });
  const revoked = t.release("revoked", { sequence: 2 });
  assert.equal(t.run("update", revoked, { trust: { ...t.env.trust, revoked: [revoked.manifestSha256] } }).status, "ERR_REVOKED");
  assert.equal(t.run("update", t.release("big", { sequence: 3 }), { minFreeBytes: Number.MAX_SAFE_INTEGER }).status, "ERR_LIMITS");
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(t.backend.calls.length, calls);
  t.project_intact();
});

test("ciclo: actualización, repetición idempotente, rollback, desinstalación y reinstalación conservan datos", { skip: SKIP }, (context) => {
  const t = lab(context);
  const first = t.run("install", t.release("v1", { sequence: 1, generation: 1 }));
  writeFileSync(join(t.root, "state", "1", "session.db"), "datos-v1");

  const v2 = t.release("v2", { sequence: 2, generation: 2 });
  const updated = t.run("update", v2);
  assert.deepEqual([updated.status, updated.previous], ["OK", first.active]);
  assert.notEqual(updated.active, first.active);
  assert.ok(existsSync(join(t.root, "state", "2")));
  assert.equal(readFileSync(join(t.root, "state", "1", "session.db"), "utf8"), "datos-v1");

  const repeated = t.run("update", v2);
  assert.deepEqual([repeated.status, repeated.active], ["NOOP", updated.active]);
  assert.equal(listSlots(t.root).length, 2);

  const back = t.run("rollback");
  assert.deepEqual([back.status, back.active, back.previous], ["OK", first.active, updated.active]);
  const forward = t.run("rollback");
  assert.deepEqual([forward.active, forward.previous], [updated.active, first.active]);

  const v3 = t.run("update", t.release("v3", { sequence: 3, generation: 2 }));
  assert.equal(v3.status, "OK");
  assert.equal(v3.previous, updated.active);
  assert.equal(listSlots(t.root).length, 3, "el slot antiguo se conserva");
  assert.ok(existsSync(join(t.root, "slots", first.active)));

  const removed = t.run("uninstall");
  assert.deepEqual([removed.status, removed.active, removed.previous], ["OK", null, v3.active]);
  assert.equal(t.run("uninstall").status, "NOOP");
  assert.equal(listSlots(t.root).length, 3);
  assert.equal(readFileSync(join(t.root, "state", "1", "session.db"), "utf8"), "datos-v1");
  assert.ok(existsSync(join(t.root, "state", "2")));
  t.project_intact();

  assert.equal(t.run("rollback").status, "ERR_NO_SLOT");
  const again = t.run("install", t.release("v1b", { sequence: 1, generation: 1 }));
  assert.equal(again.status, "OK");
  assert.equal(readFileSync(join(t.root, "state", "1", "session.db"), "utf8"), "datos-v1");
});

test("rollback rechaza slots alterados, revocados o que fallan el smoke y conserva el activo", { skip: SKIP }, (context) => {
  const t = lab(context);
  const v1 = t.release("v1", { sequence: 1 });
  const first = t.run("install", v1);
  const second = t.run("update", t.release("v2", { sequence: 2 }));
  const artifact = join(t.root, "slots", first.active, "artifact.bin");
  const original = readFileSync(artifact);
  const before = snapshot(t.root);

  writeFileSync(artifact, Buffer.alloc(original.length, 0x41));
  const calls = t.backend.calls.length;
  assert.equal(t.run("rollback").status, "ERR_INTEGRITY");
  assert.equal(t.backend.calls.length, calls, "el smoke no se ejecuta si el artefacto está alterado");
  writeFileSync(artifact, original);
  const restored = snapshot(t.root);
  assert.deepEqual(restored, before);

  t.backend.behavior.failSmoke = true;
  assert.equal(t.run("rollback").status, "ERR_SMOKE");
  t.backend.behavior.failSmoke = false;

  const revoked = t.run("rollback", null, { trust: { ...t.env.trust, revoked: [v1.manifestSha256] } });
  assert.equal(revoked.status, "ERR_REVOKED");
  assert.deepEqual(readRegistry(t.root, { bash: BASH }), { active: second.active, previous: first.active });
  assert.deepEqual(snapshot(t.root), before);
  t.project_intact();
});

test("la activación comprueba los bytes firmados después del smoke", { skip: SKIP }, (context) => {
  const t = lab(context);
  const first = t.run("install", t.release("v1"));
  const before = snapshot(t.root);
  const replaceArtifactAndMetadata = (directory) => {
    const changed = Buffer.from("synthetic-guest-X");
    writeFileSync(join(directory, "artifact.bin"), changed);
    writeFileSync(join(directory, "payload.meta"), `bytes=${changed.length}\nsha256=${sha256(changed)}\n`);
  };
  for (const [name, change] of [
    ["artefacto", replaceArtifactAndMetadata],
    ["manifiesto", (dir) => writeFileSync(join(dir, "manifest.json"), "{}")],
    ["firma", (dir) => writeFileSync(join(dir, "manifest.sig"), "x")],
  ]) {
    t.backend.behavior.duringSmoke = change;
    assert.equal(t.run("update", t.release(name, { sequence: 2 })).status, "ERR_INTEGRITY", name);
    assert.deepEqual(snapshot(t.root), before);
  }
  assert.equal(readRegistry(t.root, { bash: BASH }).active, first.active);
  t.project_intact();
});

test("una generación de estado inválida impide el commit y se conserva en disco", { skip: SKIP }, (context) => {
  const t = lab(context);
  const first = t.run("install", t.release("v1"));
  writeFileSync(join(t.root, "state", "2"), "dato ajeno\n");
  const before = snapshot(t.root);
  const result = t.run("update", t.release("v2", { sequence: 2, generation: 2 }));
  assert.equal(result.status, "ERR_STATE_DIR");
  assert.equal(readRegistry(t.root, { bash: BASH }).active, first.active);
  assert.deepEqual(snapshot(t.root), before);
  t.project_intact();
});

test("una decisión obsoleta se rechaza con ERR_STALE y conserva el puntero del competidor", { skip: SKIP }, (context) => {
  const t = lab(context);
  const first = t.run("install", t.release("v1", { sequence: 1 }));
  const second = t.run("update", t.release("v2", { sequence: 2 }));

  // update: a rollback lands while the update is importing.
  const v3 = t.release("v3", { sequence: 3 });
  t.backend.behavior.during = () => assert.equal(t.run("rollback").status, "OK");
  const stale = t.run("update", v3);
  assert.equal(stale.status, "ERR_STALE");
  assert.deepEqual(readRegistry(t.root, { bash: BASH }), { active: first.active, previous: second.active });
  assert.deepEqual(listSlots(t.root).sort(), [first.active, second.active].sort(), "solo se descarta el slot de este intento");
  assert.deepEqual(readdirSync(join(t.root, "staging")), []);

  // rollback: an uninstall lands after the rollback read the pointer, during its smoke test.
  t.backend.behavior.during = () => assert.equal(t.run("uninstall").status, "OK");
  assert.equal(t.run("rollback").status, "ERR_STALE");
  assert.deepEqual(readRegistry(t.root, { bash: BASH }), { active: null, previous: first.active });
  assert.deepEqual(listSlots(t.root).sort(), [first.active, second.active].sort());

  // install: another install wins while this one is importing.
  const winner = t.release("w", { sequence: 4 });
  t.backend.behavior.during = () => assert.equal(t.run("install", winner).status, "OK");
  assert.equal(t.run("install", t.release("late", { sequence: 5 })).status, "ERR_STALE");
  const registry = readRegistry(t.root, { bash: BASH });
  assert.ok(registry.active.startsWith(winner.manifestSha256.slice(0, 16)));
  assert.equal(listSlots(t.root).length, 3);
  t.project_intact();
});

test("un activo revocado solo se reemplaza por una secuencia estrictamente mayor y nunca se reactiva", { skip: SKIP }, (context) => {
  const t = lab(context);
  const v1 = t.release("v1", { sequence: 1 });
  const first = t.run("install", v1);
  const trust = { ...t.env.trust, revoked: [v1.manifestSha256] };
  const before = snapshot(t.root);
  const calls = t.backend.calls.length;

  for (const [name, options] of [["same", { sequence: 1, payload: Buffer.from("otro") }], ["same-gen", { sequence: 1, generation: 2, payload: Buffer.from("x") }]]) {
    const refused = t.run("update", t.release(name, options), { trust });
    assert.equal(refused.status, "ERR_DOWNGRADE", name);
    assert.deepEqual(snapshot(t.root), before, name);
  }
  assert.equal(t.run("update", v1, { trust }).status, "ERR_REVOKED");
  assert.equal(t.run("rollback", null, { trust }).status, "ERR_NO_SLOT");
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(t.backend.calls.length, calls);

  const recovered = t.run("update", t.release("v2", { sequence: 2 }), { trust });
  assert.deepEqual([recovered.status, recovered.previous], ["OK", first.active]);
  // The revoked slot is now `previous`: neither rollback nor a fresh read can bring it back.
  const blocked = t.run("rollback", null, { trust });
  assert.equal(blocked.status, "ERR_REVOKED");
  assert.deepEqual(readRegistry(t.root, { bash: BASH }), { active: recovered.active, previous: first.active });
  t.project_intact();
});

test("un fallo antes del commit conserva el activo, limpia el staging y no toca los datos", { skip: SKIP }, (context) => {
  const t = lab(context);
  t.backend.behavior.failImport = true;
  const failed = t.run("install", t.release("v1", { sequence: 1 }));
  assert.equal(failed.status, "ERR_IMPORT");
  assert.deepEqual(readRegistry(t.root, { bash: BASH }), { active: null, previous: null });
  assert.deepEqual([readdirSync(join(t.root, "staging")), listSlots(t.root)], [[], []]);
  assert.deepEqual(readdirSync(join(t.root, "state")), []);

  t.backend.behavior.failImport = false;
  const installed = t.run("install", t.release("v1b", { sequence: 1 }));
  writeFileSync(join(t.root, "state", "1", "session.db"), "datos");
  const before = snapshot(t.root);

  t.backend.behavior.failImport = true;
  assert.equal(t.run("update", t.release("v2", { sequence: 2, generation: 2 })).status, "ERR_IMPORT");
  t.backend.behavior.failImport = false;
  t.backend.behavior.failSmoke = true;
  assert.equal(t.run("update", t.release("v2b", { sequence: 2, generation: 2 })).status, "ERR_SMOKE");
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(readRegistry(t.root, { bash: BASH }).active, installed.active);
  t.project_intact();

  t.backend.behavior.failSmoke = false;
  assert.equal(t.run("update", t.release("v2c", { sequence: 2, generation: 2 })).status, "OK");
});

test("el lock del registro ocupado devuelve ERR_BUSY y descarta solo el slot de esta ejecución", { skip: SKIP }, async (context) => {
  const t = lab(context);
  const first = t.run("install", t.release("v1", { sequence: 1 }));
  const before = snapshot(t.root);
  const holder = spawn(BASH, ["-c", 'exec 9<>"$1/lock"; flock -x 9; printf "locked\\n"; read -r _', "holder", t.root], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    await new Promise((resolve, reject) => {
      holder.once("error", reject);
      holder.stdout.once("data", resolve);
    });
    const busy = t.run("update", t.release("v2", { sequence: 2 }));
    assert.equal(busy.status, "ERR_BUSY");
    assert.deepEqual(snapshot(t.root), before);
  } finally {
    holder.stdin.end();
    await new Promise((resolve) => holder.once("close", resolve));
  }
  assert.equal(t.run("update", t.release("v2b", { sequence: 2 })).status, "OK");
  assert.equal(readRegistry(t.root, { bash: BASH }).previous, first.active);
});

test("un registro corrupto se preserva y detiene el ciclo antes de importar", { skip: SKIP }, (context) => {
  const t = lab(context);
  assert.equal(t.run("install", t.release("v1", { sequence: 1 })).status, "OK");
  writeFileSync(join(t.root, "current.json"), "{}\n", { mode: 0o600 });
  const calls = t.backend.calls.length;
  assert.equal(t.run("update", t.release("v2", { sequence: 2 })).status, "ERR_OWNERSHIP");
  assert.equal(readFileSync(join(t.root, "current.json"), "utf8"), "{}\n");
  assert.equal(t.backend.calls.length, calls);
});

test("la entrada de comandos recorre el mismo ciclo con un entorno de laboratorio inyectado", { skip: SKIP }, (context) => {
  const t = lab(context);
  const first = t.run("install", t.release("v1", { sequence: 1 }));
  const environment = { ...t.env, source: { dir: t.release("v2", { sequence: 2 }).dir } };
  const io = capture();
  assert.equal(main(["update"], environment, io), 0);
  assert.equal(readRegistry(t.root, { bash: BASH }).previous, first.active);
  assert.equal(main(["rollback"], environment, io), 0);
  assert.equal(readRegistry(t.root, { bash: BASH }).active, first.active);
  assert.equal(main(["uninstall"], environment, io), 0);
  assert.equal(readRegistry(t.root, { bash: BASH }).active, null);
  assert.deepEqual(io.outs, ["OK\n", "OK\n", "OK\n"]);
  assert.equal(main(["rollback"], environment, io), 6);
  assert.equal(io.errs.at(-1), "ERR_NO_SLOT\n");
  for (const argv of [[], ["install"], ["update", "--trust-key", "k"], ["update", "extra"], ["purge"]]) {
    assert.equal(main(argv, environment, capture()), 2, argv.join(" "));
  }
});

test("el acceso de producción permanece cerrado y no depende de flags ni variables", () => {
  assert.ok(Object.isFrozen(PRODUCTION));
  assert.deepEqual(Object.values(PRODUCTION), [null, null, null, null]);
  for (const action of ["update", "rollback", "uninstall"]) {
    const io = capture();
    assert.equal(main([action], PRODUCTION, io), 4);
    assert.match(io.errs[0], /^BLOCKED: acceso de producción cerrado/);
  }
  assert.equal(main(["update"], undefined, capture()), 4);

  const home = mkdtempSync(join(tmpdir(), "termuxoc-closed-"));
  try {
    const cli = join(INSTALL_DIR, "lifecycle-cli.mjs");
    const env = {
      ...process.env, HOME: home, USERPROFILE: home, TERMUXOC_TRUST_KEY: "x", OC_TERMUX_TRUST_KEY: "x",
      OC_TERMUX_UNSAFE: "1", OC_TERMUX_ROOT: join(home, "r"), OC_TERMUX_SKIP_VERIFY: "1",
    };
    const run = (...args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8", timeout: 10_000 });
    for (const action of ["update", "rollback", "uninstall"]) {
      const result = run(action);
      assert.equal(result.status, 4, result.stderr);
      assert.match(result.stderr, /BLOCKED/);
    }
    for (const args of [["update", "--trust-key", "x"], ["update", "--skip-verify"], ["install"], []]) {
      assert.equal(run(...args).status, 2, args.join(" "));
    }
    assert.deepEqual(readdirSync(home), []);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("open: la producción cerrada también bloquea la apertura y el uso se valida", () => {
  const io = capture();
  assert.equal(main(["open", "/data/data/com.termux/files/home/projects/demo"], PRODUCTION, io), 4);
  assert.match(io.errs[0], /^BLOCKED: acceso de producción cerrado/);
  for (const argv of [["open"], ["open", ""], ["open", "a", "b"]]) {
    assert.equal(main(argv, PRODUCTION, capture()), 2, JSON.stringify(argv));
  }
  const withoutAdapter = capture();
  assert.equal(main(["open", "/x"], { root: "/x", trust: {}, backend: {}, source: {} }, withoutAdapter), 4);
  assert.match(withoutAdapter.errs[0], /falta el adaptador de apertura supervisada/);

  const home = mkdtempSync(join(tmpdir(), "termuxoc-open-closed-"));
  try {
    const cli = join(INSTALL_DIR, "lifecycle-cli.mjs");
    const result = spawnSync(process.execPath, [cli, "open", join(home, "proyecto")], {
      env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8", timeout: 10_000,
    });
    assert.equal(result.status, 4, result.stderr);
    assert.match(result.stderr, /BLOCKED/);
    assert.deepEqual(readdirSync(home), []);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// The supervised open validates the project with launcher/workspace.sh and the Termux tools.
// These tests inject a private Termux-shaped tree (options.termux) with the host bash, realpath
// and stat, so the same code path runs on Linux CI and inside Termux. Never on Windows.
function termuxTree(base) {
  const termux = join(realpathSync(base), "termux");
  const bin = join(termux, "usr", "bin");
  mkdirSync(bin, { recursive: true });
  for (const tool of ["bash", "realpath", "stat"]) {
    const found = spawnSync(BASH, ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    assert.ok(found.startsWith("/"), `falta ${tool}`);
    symlinkSync(found, join(bin, tool));
  }
  const home = join(termux, "home");
  mkdirSync(join(home, "projects"), { recursive: true });
  for (const dir of [termux, home, join(home, "projects")]) chmodSync(dir, 0o700);
  return { termux, home };
}

function openLab(context, { generation = 3, installed = true } = {}) {
  const t = lab(context);
  const tree = termuxTree(t.base);
  const slot = installed ? t.run("install", t.release("v1", { sequence: 1, generation })) : null;
  const opened = [];
  const hooks = { beforeRevalidate: null };
  const backend = {
    ...t.backend,
    open(slotDir, workspace, state, revalidate) {
      hooks.beforeRevalidate?.();
      revalidate();
      opened.push({ slotDir, workspace, state });
      return 0;
    },
  };
  // The public entry requires a configured source even when open uses an existing slot.
  const environment = { ...t.env, termux: tree.termux, backend, source: { dir: t.base } };
  const project = (name, mode = 0o700) => {
    const path = join(tree.home, "projects", name);
    mkdirSync(path);
    chmodSync(path, mode);
    return path;
  };
  const open = (path) => { const io = capture(); return { code: main(["open", path], environment, io), io }; };
  return { ...t, ...tree, slot, opened, hooks, project, open, environment };
}

test("open: valida el proyecto privado, crea el estado por proyecto y lo entrega al backend", { skip: SKIP }, (context) => {
  const t = openLab(context);
  const project = t.project("Mi app privada");
  const { code, io } = t.open(project);
  assert.equal(code, 0, io.errs.join(""));
  assert.equal(t.opened.length, 1);
  const [call] = t.opened;
  assert.equal(call.slotDir, join(t.root, "slots", t.slot.active));
  assert.equal(call.workspace, project);
  assert.equal(call.state, join(t.root, "state", "3", "projects", sha256(project)));
  assert.equal(statSync(call.state).mode & 0o777, 0o700);
  assert.equal(readFileSync(join(call.state, ".termuxoc-state"), "utf8"), "supervised-v1\n");
  assert.equal(t.open(project).code, 0);
  assert.equal(t.opened[1].state, call.state);
});

test("open: rechaza proyectos fuera de ~/projects, enlaces simbólicos y carpetas abiertas a otros", { skip: SKIP }, (context) => {
  const t = openLab(context);
  const outside = join(t.base, "fuera");
  mkdirSync(outside, { mode: 0o700 });
  symlinkSync(outside, join(t.home, "projects", "enlace"));
  const shared = t.project("compartido", 0o777);
  for (const path of [outside, join(t.home, "projects", "enlace"), shared, join(t.home, "projects", "no-existe"),
    `${t.home}/projects/../projects/x`, join(t.home, "projects", ".ssh")]) {
    const { code, io } = t.open(path);
    assert.equal(code, 6, path);
    assert.equal(io.errs.at(-1), "ERR_PATH\n", path);
  }
  assert.deepEqual(t.opened, []);
  assert.equal(existsSync(join(t.root, "state", "3", "projects")), false);
});

test("open: detecta que el proyecto se sustituyó justo antes de lanzar y no abre", { skip: SKIP }, (context) => {
  const t = openLab(context);
  const project = t.project("cambiante");
  t.hooks.beforeRevalidate = () => {
    renameSync(project, project + ".viejo");
    mkdirSync(project, { mode: 0o700 });
    chmodSync(project, 0o700);
  };
  const { code, io } = t.open(project);
  assert.equal(code, 6);
  assert.equal(io.errs.at(-1), "ERR_CHANGED\n");
  assert.deepEqual(t.opened, []);
});

test("open: sin versión instalada o con el slot activo alterado no abre nada", { skip: SKIP }, (context) => {
  const none = openLab(context, { installed: false });
  assert.equal(none.run("install", none.release("v1", { sequence: 1 })).status, "OK");
  assert.equal(none.run("uninstall", null).status, "OK");
  const project = none.project("sin-version");
  let result = none.open(project);
  assert.equal([result.code, result.io.errs.at(-1)].join(" "), "6 ERR_NO_SLOT\n");

  const t = openLab(context);
  writeFileSync(join(t.root, "slots", t.slot.active, "payload.meta"), "bytes=1\nsha256=" + "0".repeat(64) + "\n");
  result = t.open(t.project("alterado"));
  assert.equal(result.code, 6);
  assert.equal(result.io.errs.at(-1), "ERR_INTEGRITY\n");
  assert.deepEqual(t.opened, []);
});
test("no hay claves de distribución en el árbol ni lecturas de variables fuera de PATH", () => {
  const files = readdirSync(INSTALL_DIR, { recursive: true });
  assert.deepEqual(files.filter((name) => /\.(pub|pem|key|der|asc|gpg)$/i.test(name)), []);
  for (const name of ["lifecycle.mjs", "manifest.mjs", "lifecycle-cli.mjs"]) {
    const text = readFileSync(join(INSTALL_DIR, name), "utf8");
    assert.ok(!/process\.env(?!\.PATH\b)/.test(text), `${name} lee el entorno`);
    assert.ok(!/\bprocess\.argv\b/.test(text.replace(/process\.argv\.slice\(2\)/, "")), `${name} usa argv`);
  }
});
