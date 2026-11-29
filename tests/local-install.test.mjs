// Pruebas del instalador local (install/local.sh) y de su integración con install.sh y oc-termux.
// El comportamiento se comprueba con Bash contra un teléfono simulado (tests/local-install.sh).
// Las demás comprobaciones son estáticas: valores fijados, imagen y rutas.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const text = (path) => readFileSync(join(root, path), 'utf8');
const json = (path) => JSON.parse(text(path));
const BASH = process.env.TERMUXOC_TEST_BASH ?? 'bash';

// A Git for Windows bash needs its own usr\bin first on PATH for coreutils. On Linux and Termux
// TERMUXOC_TEST_BASH is normally unset and the system PATH already has them.
function bashEnvironment(extra = {}) {
  const env = { ...process.env, ...extra };
  if (process.platform === 'win32' && /[\\/]usr[\\/]bin[\\/]bash(\.exe)?$/i.test(BASH)) {
    env.PATH = `${BASH.replace(/[\\/]bash(\.exe)?$/i, '')};${env.PATH ?? ''}`;
  }
  return env;
}

function pins() {
  const body = text('install/local.sh');
  const block = body.slice(body.indexOf('oc_local_pins() {'), body.indexOf('\n}\n', body.indexOf('oc_local_pins() {')));
  const value = (name) => block.match(new RegExp(`${name}=('([^']*)'|(\\S+))`))?.slice(2).find((x) => x !== undefined);
  return {
    tag: value('oc_pin_tag'), url: value('oc_pin_url'), bytes: Number(value('oc_pin_bytes')),
    sha256: value('oc_pin_sha256'), exeBytes: Number(value('oc_pin_exe_bytes')),
    exeSha256: value('oc_pin_exe_sha256'), image: value('oc_pin_image'),
    proot: value('oc_pin_proot_distro'),
    wheelUrl: value('oc_pin_pptx_url'), wheelBytes: Number(value('oc_pin_pptx_bytes')),
    wheelSha256: value('oc_pin_pptx_sha256'),
  };
}

test('los valores fijados del instalador local coinciden con los manifiestos del repositorio', () => {
  const upstream = json('manifests/upstream-v2.4.2.json');
  const pinned = pins();
  assert.equal(pinned.tag, upstream.tag);
  assert.equal(pinned.url, `https://github.com/${upstream.repository}/releases/download/${upstream.tag}/${upstream.asset.name}`);
  assert.equal(pinned.bytes, upstream.asset.bytes);
  assert.equal(pinned.sha256, upstream.asset.sha256);
  assert.equal(pinned.exeBytes, upstream.executable.bytes);
  assert.equal(pinned.exeSha256, upstream.executable.sha256);
  assert.equal(pinned.image, upstream.smokeImage.reference.replace('docker.io/library/', '').replace('debian@', 'debian:13-slim@'));
  assert.match(pinned.image, /^debian:13-slim@sha256:[0-9a-f]{64}$/);
  assert.equal(pinned.proot, text('install/proot-backend.mjs').match(/const PIN = '([^']+)'/)?.[1]);
  assert.equal(pinned.proot, '5.10.3');
  assert.match(pinned.sha256, /^[0-9a-f]{64}$/);
  assert.match(pinned.exeSha256, /^[0-9a-f]{64}$/);
  const { wheel } = json('manifests/python-extras.json');
  assert.equal(pinned.wheelUrl, wheel.url);
  assert.equal(pinned.wheelBytes, wheel.bytes);
  assert.equal(pinned.wheelSha256, wheel.sha256);
  assert.equal(new URL(wheel.url).pathname.split('/').at(-1), wheel.name);
  const provision = text('guest/provision.sh');
  assert.ok(provision.includes('wheel=' + wheel.name));
  assert.match(provision, /pip install [^\n]*\\\n\s+"\$stage\/\$wheel"/);
});

test('la imagen de Debian fijada es la misma que verifica el flujo ARM64', () => {
  const upstream = json('manifests/upstream-v2.4.2.json');
  const digest = upstream.smokeImage.reference.match(/@(sha256:[0-9a-f]{64})$/)?.[1];
  assert.ok(digest);
  assert.ok(text('install/local.sh').includes(`@${digest}`));
});

test('el instalador local no lee el entorno ni los argumentos para elegir qué descargar', () => {
  const body = text('install/local.sh');
  // Las únicas variables que lee son las del sondeo de la plataforma y las rutas que ese sondeo valida.
  for (const forbidden of [/\$\{?OC_[A-Z_]*URL/, /\$\{?OC_[A-Z_]*SHA/, /\$\{?TERMUXOC_[A-Z_]*/, /\$\{?OPENCODE_[A-Z_]*/, /\$\{?PD_DOCKER_AUTH/]) {
    assert.doesNotMatch(body, forbidden);
  }
  const fetches = [...body.matchAll(/^[ \t]+oc_local_fetch (.+?) \|\| return \$\?$/gm)].map((match) => match[1]);
  assert.deepEqual(fetches, [
    '"$oc_pin_url" "$archive" "$oc_pin_bytes" "$oc_pin_sha256"',
    '"$oc_pin_pptx_url" "$wheel" "$oc_pin_pptx_bytes" "$oc_pin_pptx_sha256"',
  ]);
  assert.match(body, /--proto '=https' --proto-redir '=https'/);
  assert.match(body, /--max-filesize "\$bytes"/);
  assert.match(body, /oc_local_verify_file "\$dest" "\$bytes" "\$sha"/);
});

test('la apertura enlaza solo el proyecto y su estado y no usa los modos que exponen el home de Termux', () => {
  const body = text('install/local.sh');
  const open = body.slice(body.indexOf('exec "$oc_prefix/bin/proot-distro" login'));
  assert.equal([...open.slice(0, open.indexOf('--open') + 6).matchAll(/--bind/g)].length, 2);
  assert.match(open, /login --isolated --user oc-termux/);
  assert.doesNotMatch(open, /--shared-home|--shared-tmp|--no-link2symlink|--minimal/);
});

test('install.sh --local y la entrada oc-termux enlazan el instalador y conservan los códigos anteriores', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'termuxoc-local-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['install.sh', 'install', 'launcher', 'guest']) cpSync(join(root, name), join(dir, name), { recursive: true });
  const home = join(dir, 'home');
  const prefix = join(dir, 'prefix');
  mkdirSync(home);
  mkdirSync(join(prefix, 'bin'), { recursive: true });
  const before = readdirSync(dir, { recursive: true }).sort();
  const run = (script, ...args) => spawnSync(BASH, [script, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'],
    env: bashEnvironment({ HOME: home, PREFIX: prefix, TERMUX_APK_RELEASE: 'F_DROID' }),
  });
  const plain = run('install.sh', '--local', '--yes');
  assert.equal(plain.status, 3, plain.stderr);
  assert.match(plain.stderr, /requisitos mínimos \(ERR_HOST\)/);
  assert.equal(run('install.sh', '--local').status, 3);
  for (const args of [['--yes'], ['--local', '--force'], ['--plan', '--yes'], ['--local', '--yes', 'x']]) {
    const result = run('install.sh', ...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.stderr, /Uso:/);
  }
  assert.equal(run('install.sh').status, 4);
  assert.equal(run('install.sh', '--with-deps').status, 4);
  assert.equal(run('install.sh', '--plan').status, 3);
  assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), before, 'ningún modo escribe en un host no Android');
  const doctor = run('launcher/oc-termux', 'doctor', '--json');
  assert.equal(JSON.parse(doctor.stdout).distribution, 'BLOCKED');
  assert.equal(run('launcher/oc-termux', 'open', '--workspace', join(home, 'projects', 'x')).status, 3);
  assert.equal(run('launcher/oc-termux', 'uninstall').status, 3);
  assert.equal(run('launcher/oc-termux', 'export', 'demo', 'salida/informe.pdf').status, 4);
  assert.equal(run('launcher/oc-termux', 'serve', 'demo').status, 4);
  assert.equal(run('launcher/oc-termux', 'pkg', 'python3-numpy').status, 4);
  assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), before);
});

test('el comportamiento del instalador local funciona contra un teléfono simulado', { timeout: 280_000 }, () => {
  const result = spawnSync(BASH, ['tests/local-install.sh'], { cwd: root, encoding: 'utf8', timeout: 270_000, env: bashEnvironment() });
  assert.ifError(result.error);
  const failed = result.stdout.split(/\r?\n/).filter((line) => line.startsWith('FAIL '));
  assert.deepEqual(failed, [], result.stderr);
  assert.match(result.stdout, /^RESUMEN fallos=0$/m);
  assert.ok(result.stdout.split(/\r?\n/).filter((line) => line.startsWith('PASS ')).length >= 50);
  assert.equal(result.status, 0, result.stderr);
});
