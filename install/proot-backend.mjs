// Laboratory dependency for runLifecycle. Production does not construct this adapter.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync,
  realpathSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_ARTIFACT_BYTES } from './manifest.mjs';

const PREFIX = '/data/data/com.termux/files/usr';
const BIN = PREFIX + '/bin';
const CONTAINERS = PREFIX + '/var/lib/proot-distro/containers';
const VERIFIER = fileURLToPath(new URL('../tools/verify-guest.mjs', import.meta.url));
const SLOT_ID = /^[0-9a-f]{16}-[A-Za-z0-9]{8}$/;
const PIN = '5.10.3';
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const environment = {
  PATH: BIN + ':/system/bin', PREFIX, HOME: '/data/data/com.termux/files/home',
  TMPDIR: PREFIX + '/tmp', LC_ALL: 'C', PD_FORCE_NO_COLORS: '1',
};

function requireLab(condition, reason) {
  if (!condition) throw new Error(reason);
}

function directory(path, privateMode = false) {
  const st = lstatSync(path, { bigint: true });
  requireLab(st.isDirectory(), 'directorio de laboratorio inválido');
  if (privateMode && typeof process.getuid === 'function') {
    requireLab(st.uid === BigInt(process.getuid()) && (st.mode & 0o777n) === 0o700n, 'directorio no privado');
  }
  return st;
}

function openRegular(path, max) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    requireLab(st.isFile() && st.size > 0 && st.size <= max && lstatSync(path).isFile(), 'archivo inválido');
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function readSmall(path, max) {
  const fd = openRegular(path, max);
  try {
    const size = fstatSync(fd).size;
    requireLab(size > 0 && size <= max, 'metadatos fuera del límite');
    const data = Buffer.alloc(size + 1);
    let used = 0;
    while (used < data.length) {
      const n = readSync(fd, data, used, data.length - used, null);
      if (n === 0) break;
      used += n;
    }
    requireLab(used === size, 'metadatos cambiaron durante la lectura');
    return data.subarray(0, used);
  } finally { closeSync(fd); }
}

// Both consumers reopen an archive by name. Give them the same private copy, outside
// the slot, and compare the copied bytes to the signed outer hash before either runs.
function copyArchive(source, target, artifact) {
  const hash = createHash('sha256');
  const input = openRegular(source, artifact.bytes);
  try {
    const output = openSync(target, 'wx', 0o600);
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let total = 0;
      for (;;) {
        const n = readSync(input, buffer, 0, buffer.length, null);
        if (n === 0) break;
        total += n;
        requireLab(total <= artifact.bytes, 'tamaño OCI incorrecto');
        const chunk = buffer.subarray(0, n);
        hash.update(chunk);
        writeFileSync(output, chunk);
      }
      requireLab(total === artifact.bytes && hash.digest('hex') === artifact.sha256, 'hash externo OCI incorrecto');
    } finally { closeSync(output); }
  } finally { closeSync(input); }
}

const identity = (st) => `${st.dev}:${st.ino}`;

function runtimeIdentity(containers, name, configDigest) {
  directory(containers);
  const container = join(containers, name);
  const containerId = identity(directory(container));
  const rootfsId = identity(directory(join(container, 'rootfs')));
  const data = readSmall(join(container, 'manifest.json'), 4 * 1024 * 1024);
  if (configDigest !== undefined) {
    const installed = JSON.parse(data);
    const config = installed.image_config?.config;
    requireLab(installed.arch === 'aarch64' && installed.manifest?.config?.digest === configDigest
      && installed.image_config?.architecture === 'arm64' && installed.image_config?.os === 'linux'
      && config?.User === '10001:10001' && config.WorkingDir === '/workspace'
      && JSON.stringify(config.Entrypoint) === '["/usr/local/libexec/oc-termux-lab"]'
      && JSON.stringify(config.Cmd) === '["--self-test"]', 'metadatos instalados no coinciden con el OCI');
  }
  return [containerId, rootfsId, createHash('sha256').update(data).digest('hex')].join('/');
}

// root is the same private root supplied to runLifecycle. spawn and containersDir are
// injectable for process-contract tests. No CLI argument or environment selects them.
export function createProotLabBackend({ root, spawn = spawnSync, containersDir = CONTAINERS }) {
  requireLab(isAbsolute(root) && isAbsolute(containersDir), 'se requieren rutas absolutas');
  root = resolve(root);
  const records = join(root, 'proot-lab');

  function run(command, args, cwd, timeout = 60_000) {
    const result = spawn(command, args, {
      cwd, env: { ...environment }, shell: false, windowsHide: true, encoding: 'utf8',
      timeout, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
    requireLab(!result.error && !result.signal && result.status === 0, 'falló ' + basename(command));
    return result;
  }

  function preflight(cwd) {
    const arch = run(BIN + '/dpkg', ['--print-architecture'], cwd).stdout.trim();
    requireLab(arch === 'aarch64', 'se requiere Termux aarch64');
    // Version 5.10.3 prints its version footer to stderr and has no --version option.
    const help = run(BIN + '/proot-distro', ['run', '--help'], cwd).stderr;
    requireLab(help.includes("PRoot-Distro version '" + PIN + "' by")
      && ['--isolated', '--bind', '--user'].every((flag) => help.includes(flag)), 'PRoot-Distro incompatible');
  }

  function locate(path, allowSlots) {
    const id = basename(path);
    requireLab(SLOT_ID.test(id) && (path === join(root, 'staging', id)
      || (allowSlots && path === join(root, 'slots', id))), 'slot de laboratorio inválido');
    directory(root, true);
    directory(dirname(path), true);
    const slotId = identity(directory(path, true));
    return { record: join(records, id), name: 'oc-termux-lab-' + id, slotId };
  }

  function installed(path) {
    const { record, name, slotId } = locate(path, true);
    directory(records, true);
    directory(record, true);
    const receipt = JSON.parse(readSmall(join(record, 'receipt.json'), 512));
    requireLab(receipt.slotId === slotId && VERSION.test(receipt.version), 'recibo inválido');
    return { record, name, receipt };
  }

  function bindPath(path) {
    const resolved = realpathSync(path);
    requireLab(!/[:\x00-\x1f\x7f]/.test(resolved.slice(parse(resolved).root.length)), 'bind ambiguo');
    return resolved;
  }

  return {
    importArtifact({ artifactPath, destination, manifest }) {
      const { record, name, slotId } = locate(destination, false);
      const version = manifest.upstream?.tag?.slice(1);
      const artifact = manifest.artifact;
      requireLab(manifest.channel === 'lab' && manifest.backend?.name === 'proot-distro'
        && manifest.backend.version === PIN && manifest.guest?.arch === 'aarch64'
        && manifest.guest?.libc === 'glibc' && manifest.upstream.tag === 'v' + version
        && VERSION.test(version), 'manifiesto incompatible');
      requireLab(artifactPath === join(destination, 'artifact.bin')
        && Number.isSafeInteger(artifact?.bytes) && artifact.bytes > 0 && artifact.bytes <= MAX_ARTIFACT_BYTES
        && /^[0-9a-f]{64}$/.test(artifact.sha256) && /^sha256:[0-9a-f]{64}$/.test(artifact.ociDigest),
      'artefacto local inválido');
      preflight(destination);
      mkdirSync(records, { recursive: true, mode: 0o700 });
      directory(records, true);
      // Exclusive reservation. A failed or interrupted import has no ready receipt.
      mkdirSync(record, { mode: 0o700 });
      const archive = join(record, 'guest.oci.tar');
      try {
        copyArchive(artifactPath, archive, artifact);
        const report = JSON.parse(run(process.execPath, [VERIFIER, archive], record, 300_000).stdout);
        requireLab(report.bytes === artifact.bytes && report.platform === 'linux/arm64'
          && report.manifestDigest === artifact.ociDigest && /^sha256:[0-9a-f]{64}$/.test(report.configDigest),
        'el OCI observado no coincide con el manifiesto firmado');
        requireLab(!lstatSync(join(containersDir, name), { throwIfNoEntry: false }), 'nombre ya ocupado');
        // PRoot-Distro rechecks the name while holding its per-container install lock.
        run(BIN + '/proot-distro', ['install', '--name', name, '--architecture', 'aarch64', './guest.oci.tar'],
          record, 600_000);
        const runtime = runtimeIdentity(containersDir, name, report.configDigest);
        mkdirSync(join(record, 'workspace'), { mode: 0o700 });
        writeFileSync(join(record, 'receipt.json'), JSON.stringify({ slotId, version, runtime }),
          { flag: 'wx', mode: 0o600 });
      } finally {
        try { unlinkSync(archive); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    },

    smoke(path) {
      try {
        const { record, name, receipt } = installed(path);
        const workspace = join(record, 'workspace');
        directory(workspace, true);
        const resolved = bindPath(workspace);
        preflight(record);
        const args = ['run', '--isolated', '--user', 'oc-termux', '--bind', resolved + ':/workspace', name, '--'];
        for (const operation of ['--self-test', '--version', '--help']) {
          requireLab(runtimeIdentity(containersDir, name) === receipt.runtime, 'contenedor sustituido');
          const output = run(BIN + '/proot-distro', [...args, operation], record).stdout.trim();
          // The CLI prints "opencode v<version>", not the bare version number.
          if (operation === '--version' && output !== 'opencode v' + receipt.version) return false;
          if (operation === '--help' && !output) return false;
        }
        return true;
      } catch { return false; }
    },

    open(path, workspace, state, revalidate) {
      const { record, name, receipt } = installed(path);
      requireLab(dirname(path) === join(root, 'slots'), 'solo se abre un slot publicado');
      directory(workspace);
      directory(state, true);
      const projectBind = bindPath(workspace) + ':/workspace';
      const stateBind = bindPath(state) + ':/oc-termux-state';
      preflight(record);
      requireLab(runtimeIdentity(containersDir, name) === receipt.runtime, 'contenedor sustituido');
      revalidate();
      const term = /^[A-Za-z0-9_.+-]{1,64}$/.test(process.env.TERM ?? '') ? process.env.TERM : 'xterm-256color';
      const result = spawn(BIN + '/proot-distro', [
        'run', '--isolated', '--user', 'oc-termux', '--bind', projectBind, '--bind', stateBind, name, '--', '--open',
      ], { cwd: record, env: { ...environment, TERM: term }, shell: false, stdio: 'inherit' });
      requireLab(!result.error && Number.isInteger(result.status), 'falló la apertura');
      return result.status;
    },
  };
}
