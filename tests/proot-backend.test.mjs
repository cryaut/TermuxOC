import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createProotLabBackend } from '../install/proot-backend.mjs';
import { baseManifest, sha256 } from './lab-fixtures.mjs';

const verifier = fileURLToPath(new URL('../tools/verify-guest.mjs', import.meta.url));
const slot = '1234567890abcdef-Ab12Cd34';
const alias = 'oc-termux-lab-' + slot;
const configDigest = 'sha256:' + sha256('image config');
const ociDigest = 'sha256:' + sha256('image manifest');

// A real, shell-free child process stands in for the Termux executables on Windows.
const fakeProgram = `
  import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
  import { join } from 'node:path';
  const [runtime, binary, ...args] = process.argv.slice(2);
  const options = JSON.parse(readFileSync(join(runtime, 'fixture.json')));
  if (binary.endsWith('/dpkg') && args.join(' ') === '--print-architecture') {
    console.log(options.arch);
  } else if (binary.endsWith('/proot-distro') && args.join(' ') === 'run --help') {
    console.error("--user --bind " + options.isolated + "\\nPRoot-Distro version '" + options.pin + "' by Termux (@sylirre).");
  } else if (binary.endsWith('/proot-distro') && args[0] === 'install') {
    if (options.installFails) process.exit(1);
    const path = join(runtime, args[2]);
    mkdirSync(path);
    mkdirSync(join(path, 'rootfs'));
    writeFileSync(join(path, 'manifest.json'), JSON.stringify({
      arch: 'aarch64', manifest: { config: { digest: options.configDigest } },
      image_config: { os: 'linux', architecture: 'arm64', config: {
        User: '10001:10001', WorkingDir: '/workspace', Entrypoint: ['/usr/local/libexec/oc-termux-lab'],
        Cmd: ['--self-test'],
      } },
    }));
  } else if (binary.endsWith('/proot-distro') && args[0] === 'run') {
    const op = args.at(-1);
    if (options.fail === op) process.exit(1);
    if (op === '--version') console.log(options.version);
    if (op === '--help') console.log(options.help);
  } else process.exit(2);
`;

function validOci(root) {
  const blobs = join(root, 'blobs', 'sha256');
  mkdirSync(blobs, { recursive: true });
  function blob(type, value) {
    const data = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    const hex = sha256(data);
    writeFileSync(join(blobs, hex), data);
    return { mediaType: 'application/vnd.oci.image.' + type, digest: 'sha256:' + hex, size: data.length };
  }
  const emptyTar = Buffer.alloc(1024);
  const layer = blob('layer.v1.tar+gzip', gzipSync(emptyTar));
  const config = blob('config.v1+json', {
    architecture: 'arm64', os: 'linux', rootfs: { type: 'layers', diff_ids: ['sha256:' + sha256(emptyTar)] },
    config: { User: '10001:10001', WorkingDir: '/workspace', Entrypoint: ['/usr/local/libexec/oc-termux-lab'],
      Cmd: ['--self-test'] },
  });
  const descriptor = blob('manifest.v1+json', { schemaVersion: 2, config, layers: [layer] });
  writeFileSync(join(root, 'oci-layout'), JSON.stringify({ imageLayoutVersion: '1.0.0' }));
  writeFileSync(join(root, 'index.json'), JSON.stringify({ schemaVersion: 2, manifests: [descriptor] }));
  const archive = join(root, 'source.tar');
  execFileSync('tar', ['-cf', archive, '-C', root, 'oci-layout', 'index.json', 'blobs']);
  return { payload: readFileSync(archive), ociDigest: descriptor.digest, configDigest: config.digest };
}

function fixture(t, realOCI = false) {
  const root = mkdtempSync(join(tmpdir(), 'oc lab & files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtime = join(root, 'runtime');
  const staging = join(root, 'staging', slot);
  const published = join(root, 'slots', slot);
  for (const dir of [runtime, join(root, 'staging'), staging, join(root, 'slots')]) {
    mkdirSync(dir, { mode: 0o700 });
  }
  const fake = join(root, 'fake-tool.mjs');
  writeFileSync(fake, fakeProgram);
  const image = realOCI ? validOci(root) : {
    payload: Buffer.from('opaque archive for the process-contract test'), ociDigest, configDigest,
  };
  const { payload } = image;
  const artifactPath = join(staging, 'artifact.bin');
  writeFileSync(artifactPath, payload);
  const manifest = baseManifest();
  Object.assign(manifest.artifact, { bytes: payload.length, sha256: sha256(payload), ociDigest: image.ociDigest });
  const report = { bytes: payload.length, platform: 'linux/arm64', manifestDigest: image.ociDigest, configDigest: image.configDigest };
  const options = { arch: 'aarch64', isolated: '--isolated', pin: '5.10.3', version: 'opencode v2.4.2', help: 'opencode help', configDigest: image.configDigest };
  const calls = [];
  const hooks = { realVerifier: realOCI };
  function spawn(command, args, opts) {
    calls.push({ command, args, opts });
    assert.equal(opts.shell, false);
    if (opts.stdio === 'inherit') {
      // Only the interactive open runs attached to the terminal, and only with --open.
      assert.equal(args.at(-1), '--open');
      return { status: options.openStatus ?? 0 };
    }
    assert.equal(opts.stdio[0], 'ignore');
    assert.ok(opts.timeout > 0);
    assert.equal(opts.env.PD_DOCKER_AUTH, undefined);
    if (command === process.execPath) {
      assert.equal(args[0], verifier);
      assert.deepEqual(readFileSync(args[1]), payload);
      hooks.verifier?.();
      if (hooks.realVerifier) {
        return spawnSync(command, args, { ...opts, env: process.env });
      }
      return { status: 0, stdout: JSON.stringify(report) };
    }
    if (args[0] === 'install') {
      assert.deepEqual(args, ['install', '--name', alias, '--architecture', 'aarch64', './guest.oci.tar']);
      assert.deepEqual(readFileSync(join(opts.cwd, args.at(-1))), payload);
    }
    writeFileSync(join(runtime, 'fixture.json'), JSON.stringify(options));
    return spawnSync(process.execPath, [fake, runtime, command, ...args], opts);
  }
  const backend = () => createProotLabBackend({ root, spawn, containersDir: runtime });
  const request = { artifactPath, destination: staging, manifest };
  const installs = () => calls.filter(({ args }) => args[0] === 'install');
  const runs = () => calls.filter(({ args }) => args[0] === 'run' && args[1] === '--isolated' && args.at(-1) !== '--open');
  const opens = () => calls.filter(({ args }) => args.at(-1) === '--open');
  return { root, staging, published, runtime, payload, report, options, hooks, request, backend, installs, runs, opens, calls };
}

test('importa una copia local comprobada y conserva el smoke tras publicar y recrear el adaptador', (t) => {
  const f = fixture(t, true);
  const backend = f.backend();
  f.hooks.verifier = () => writeFileSync(f.request.artifactPath, 'cambio posterior del slot');
  backend.importArtifact(f.request);
  assert.equal(f.installs().length, 1);
  assert.equal(existsSync(join(f.installs()[0].opts.cwd, 'guest.oci.tar')), false);
  assert.equal(backend.smoke(f.staging), true);
  renameSync(f.staging, f.published);
  writeFileSync(join(f.published, 'receipt.json'), JSON.stringify({ name: 'contenedor-ajeno', version: '0.0.0' }));
  writeFileSync(join(f.published, 'manifest.json'), '{}');
  assert.equal(f.backend().smoke(f.published), true);
  assert.deepEqual(f.runs().map(({ args }) => args.at(-1)), [
    '--self-test', '--version', '--help', '--self-test', '--version', '--help',
  ]);
  for (const { args } of f.runs()) {
    const workspace = realpathSync(join(f.root, 'proot-lab', slot, 'workspace'));
    assert.deepEqual(args.slice(0, -1), ['run', '--isolated', '--user', 'oc-termux', '--bind',
      workspace + ':/workspace', alias, '--']);
  }
});

test('rechaza otro backend, arquitectura, ruta externa y digest externo antes de instalar', (t) => {
  const f = fixture(t);
  const backend = f.backend();
  const m = f.request.manifest;
  for (const overrides of [
    { channel: 'production' }, { guest: { arch: 'x86_64', libc: 'glibc' } },
    { backend: { name: 'proot-distro', version: '5.10.2' } },
  ]) {
    assert.throws(() => backend.importArtifact({ ...f.request, manifest: { ...m, ...overrides } }));
  }
  assert.throws(() => backend.importArtifact({ ...f.request, artifactPath: m.artifact.url }));
  assert.throws(() => backend.importArtifact({ ...f.request, destination: join(f.root, 'staging', 'otro') }));
  m.artifact.sha256 = sha256('otro');
  assert.throws(() => backend.importArtifact(f.request), /hash externo/);
  assert.equal(f.installs().length, 0);
});

test('comprueba arquitectura del host, versión exacta y capacidad --isolated', (t) => {
  const f = fixture(t);
  const backend = f.backend();
  for (const change of [{ arch: 'x86_64' }, { arch: 'aarch64', pin: '5.10.30' }, { pin: '5.10.3', isolated: '' }]) {
    Object.assign(f.options, change);
    assert.throws(() => backend.importArtifact(f.request));
  }
  assert.equal(f.installs().length, 0);
});

test('compara el digest del manifiesto OCI observado incluso si coincide el hash externo', (t) => {
  const f = fixture(t);
  f.report.manifestDigest = configDigest;
  assert.throws(() => f.backend().importArtifact(f.request), /OCI observado/);
  assert.equal(f.installs().length, 0);
  assert.equal(f.backend().smoke(f.staging), false);
});

test('el verificador OCI real rechaza un archivo opaco antes de invocar install', (t) => {
  const f = fixture(t);
  f.hooks.realVerifier = true;
  assert.throws(() => f.backend().importArtifact(f.request));
  assert.equal(f.installs().length, 0);
});

test('un nombre ocupado permanece intacto y nunca se adopta para smoke', (t) => {
  const f = fixture(t);
  const marker = join(f.runtime, alias, 'marker');
  mkdirSync(join(f.runtime, alias));
  writeFileSync(marker, 'ajeno');
  assert.throws(() => f.backend().importArtifact(f.request), /nombre ya ocupado/);
  assert.equal(f.backend().smoke(f.staging), false);
  assert.equal(f.installs().length, 0);
  assert.equal(f.runs().length, 0);
  assert.equal(readFileSync(marker, 'utf8'), 'ajeno');
});

test('una importación parcial nunca obtiene recibo ni lanza un contenedor posterior', (t) => {
  const f = fixture(t);
  f.options.installFails = true;
  assert.throws(() => f.backend().importArtifact(f.request));
  mkdirSync(join(f.runtime, alias));
  assert.equal(f.backend().smoke(f.staging), false);
  assert.equal(f.runs().length, 0);
});

test('exige configuración instalada coincidente y rechaza cambios de identidad antes de smoke', (t) => {
  const f = fixture(t);
  f.options.configDigest = 'sha256:' + sha256('otra configuración');
  assert.throws(() => f.backend().importArtifact(f.request), /metadatos instalados/);
  assert.equal(f.backend().smoke(f.staging), false);
  const ok = fixture(t);
  ok.backend().importArtifact(ok.request);
  const manifest = join(ok.runtime, alias, 'manifest.json');
  writeFileSync(manifest, '{}');
  assert.equal(ok.backend().smoke(ok.staging), false);
  assert.equal(ok.runs().length, 0);
});

test('rechaza el fallo del entrypoint, la versión incorrecta y la ayuda vacía', (t) => {
  const f = fixture(t);
  const backend = f.backend();
  backend.importArtifact(f.request);
  for (const change of [{ fail: '--self-test' }, { fail: '', version: 'opencode v2.4.20' }, { version: 'opencode v2.4.2', help: '' }]) {
    Object.assign(f.options, change);
    assert.equal(backend.smoke(f.staging), false);
  }
  assert.deepEqual(f.runs().map(({ args }) => args.at(-1)), [
    '--self-test', '--self-test', '--version', '--self-test', '--version', '--help',
  ]);
});


// ---- Apertura supervisada (perfil por defecto) -------------------------------------------

function published(t) {
  const f = fixture(t);
  f.backend().importArtifact(f.request);
  renameSync(f.staging, f.published);
  const workspace = join(f.root, 'Mi proyecto & más');
  const state = join(f.root, 'estado');
  mkdirSync(workspace, { mode: 0o700 });
  mkdirSync(state, { mode: 0o700 });
  return { ...f, workspace, state };
}
const noop = () => {};

test('open lanza el contenedor aislado con los dos enlaces exactos, entorno mínimo y devuelve su código', (t) => {
  const f = published(t);
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'secreto-de-prueba';
  t.after(() => { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; });
  f.options.openStatus = 7;
  let revalidated = 0;
  const status = f.backend().open(f.published, f.workspace, f.state, () => {
    revalidated++;
    // La comprobación final del proyecto ocurre tras el preflight y antes de lanzar el proceso.
    assert.equal(f.opens().length, 0);
    assert.ok(f.calls.some(({ command, args }) => command.endsWith('/dpkg') && args[0] === '--print-architecture'));
  });
  assert.equal(status, 7);
  assert.equal(revalidated, 1);
  const [call] = f.opens();
  assert.equal(f.opens().length, 1);
  assert.deepEqual(call.args, ['run', '--isolated', '--user', 'oc-termux',
    '--bind', realpathSync(f.workspace) + ':/workspace', '--bind', realpathSync(f.state) + ':/oc-termux-state',
    alias, '--', '--open']);
  assert.equal(call.opts.shell, false);
  assert.equal(call.opts.stdio, 'inherit');
  assert.equal(call.opts.cwd, join(f.root, 'proot-lab', slot));
  assert.deepEqual(Object.keys(call.opts.env).sort(), ['HOME', 'LC_ALL', 'PATH', 'PD_FORCE_NO_COLORS', 'PREFIX', 'TERM', 'TMPDIR']);
  assert.equal(JSON.stringify(call.opts.env).includes('secreto-de-prueba'), false);
});

test('open no lanza nada si la revalidación del proyecto falla', (t) => {
  const f = published(t);
  assert.throws(() => f.backend().open(f.published, f.workspace, f.state, () => { throw new Error('el proyecto cambió'); }),
    /el proyecto cambió/);
  assert.equal(f.opens().length, 0);
});

test('open rechaza un slot sin publicar y un contenedor sustituido', (t) => {
  const staged = fixture(t);
  staged.backend().importArtifact(staged.request);
  const place = join(staged.root, 'proyecto');
  const status = join(staged.root, 'estado');
  mkdirSync(place, { mode: 0o700 });
  mkdirSync(status, { mode: 0o700 });
  assert.throws(() => staged.backend().open(staged.staging, place, status, noop), /slot publicado/);
  assert.equal(staged.opens().length, 0);

  const f = published(t);
  writeFileSync(join(f.runtime, alias, 'manifest.json'), '{}');
  assert.throws(() => f.backend().open(f.published, f.workspace, f.state, noop), /contenedor sustituido/);
  assert.equal(f.opens().length, 0);
});

const posix = process.platform === 'win32' ? { skip: 'requiere modos y nombres POSIX (no Windows)' } : {};

test('open exige un estado privado y rechaza rutas de enlace ambiguas', posix, (t) => {
  const f = published(t);
  chmodSync(f.state, 0o755);
  assert.throws(() => f.backend().open(f.published, f.workspace, f.state, noop), /directorio no privado/);
  chmodSync(f.state, 0o700);
  const ambiguous = join(f.root, 'proyecto:ambiguo');
  mkdirSync(ambiguous, { mode: 0o700 });
  assert.throws(() => f.backend().open(f.published, ambiguous, f.state, noop), /bind ambiguo/);
  assert.equal(f.opens().length, 0);
});