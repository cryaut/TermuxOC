// Local staging and lifecycle on top of install/registry.sh.
//
// Runtime: Node.js 22 (node:crypto Ed25519, strict parsing, streamed hashing). It is used only
// after dependencies are installed. `install.sh --plan`, `doctor` and the platform probe stay
// Bash-only. The registry pointer and its lock are owned by registry.sh; every mutation of
// current.json goes through oc_registry_transition.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withHttpsRelease } from './https-source.mjs';
import { LifecycleError, MAX_MANIFEST_BYTES, loadManifest } from './manifest.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const REGISTRY = join(here, 'registry.sh');
const SLOT_VERIFY = join(here, 'slot-verify.sh');
const WORKSPACE = join(here, '../launcher/workspace.sh');
const TERMUX = '/data/data/com.termux/files';
const SLOT_ID = /^[0-9a-f]{16}-[A-Za-z0-9]{8}$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const COMMITTED = new Set(['OK', 'COMMITTED_RECOVER']);
const REJECTED_BEFORE_COMMIT = new Set(['ERR_BUSY', 'ERR_STALE', 'ERR_INTEGRITY', 'ERR_NO_SLOT', 'ERR_ACTION', 'ERR_JOURNAL']);
const GiB = 1024 ** 3;

// Production stays closed until a distribution key, a real backend, a real source and
// Android ARM64 evidence exist. Filling these fields is a reviewed code change. No flag,
// environment variable or file path can fill them at run time.
export const PRODUCTION = Object.freeze({ root: null, trust: null, backend: null, source: null });

const fail = (code, detail) => { throw new LifecycleError(code, detail); };
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function lstatOrNull(path) {
  try { return lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function assertPrivateDir(path) {
  const st = lstatOrNull(path);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) fail('ERR_OWNERSHIP', 'directorio');
  if (typeof process.getuid === 'function' && (st.uid !== process.getuid() || (st.mode & 0o777) !== 0o700)) {
    fail('ERR_OWNERSHIP', 'modo o propietario');
  }
}

function mkdirPrivate(dir) {
  try {
    mkdirSync(dir, { mode: 0o700 });
    chmodSync(dir, 0o700);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  assertPrivateDir(dir);
}

function ensureLayout(root) {
  mkdirSync(dirname(root), { recursive: true });
  for (const dir of [root, join(root, 'slots'), join(root, 'staging'), join(root, 'state')]) {
    mkdirPrivate(dir);
  }
}

function readSmall(path, max) {
  const pathInfo = lstatOrNull(path);
  if (!pathInfo?.isFile()) fail('ERR_SOURCE', 'archivo');
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > max) fail('ERR_SOURCE', 'archivo');
    const bytes = Buffer.allocUnsafe(max + 1);
    let total = 0;
    while (total <= max) {
      const count = readSync(fd, bytes, total, bytes.length - total, null);
      if (count === 0) return bytes.subarray(0, total);
      total += count;
    }
    fail('ERR_SOURCE', 'tamaño de archivo');
  } catch (error) {
    if (error instanceof LifecycleError) throw error;
    fail('ERR_SOURCE', 'lectura de archivo');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function writeNew(path, data) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

// Copies at most `limit` bytes and hashes them. A source larger than the limit aborts.
function copyVerified(source, destination, limit) {
  const st = lstatOrNull(source);
  if (!st || !st.isFile() || st.isSymbolicLink()) fail('ERR_SOURCE', 'artefacto');
  const input = openSync(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let output;
  try {
    if (!fstatSync(input).isFile()) fail('ERR_SOURCE', 'artefacto');
    output = openSync(destination, 'wx', 0o600);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(1 << 20);
    let total = 0;
    for (;;) {
      const read = readSync(input, buffer, 0, buffer.length, null);
      if (read === 0) break;
      total += read;
      if (total > limit) fail('ERR_SIZE');
      hash.update(buffer.subarray(0, read));
      for (let written = 0; written < read;) written += writeSync(output, buffer, written, read - written);
    }
    fsyncSync(output);
    return { bytes: total, sha256: hash.digest('hex') };
  } finally {
    if (output !== undefined) closeSync(output);
    closeSync(input);
  }
}

function removeOwned(root, path) {
  const st = lstatOrNull(path);
  if (!st) return;
  const base = realpathSync(root) + sep;
  if (st.isSymbolicLink() || !realpathSync(path).startsWith(base)) fail('ERR_OWNERSHIP', 'limpieza');
  rmSync(path, { recursive: true, force: true });
}

function bash(options, script, args) {
  const result = spawnSync(options.bash ?? 'bash', ['-c', script, 'oc-termux', ...args], {
    encoding: 'utf8',
    timeout: 120_000,
    env: { PATH: process.env.PATH, LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) fail('ERR_REGISTRY', result.error.code);
  return result;
}

export function readRegistry(root, options = {}) {
  const result = bash(options, 'source "$1" && oc_registry_read "$2" && printf "%s\\n%s\\n" "$oc_active" "$oc_previous"',
    [REGISTRY, root]);
  if (result.status !== 0) fail('ERR_OWNERSHIP', 'registro');
  const [active, previous] = result.stdout.split('\n');
  return { active: active === 'null' ? null : active, previous: previous === 'null' ? null : previous };
}

function snapshotArgs(snapshot) {
  if (!snapshot) return ['', '', '', ''];
  const artifact = snapshot.manifest.artifact;
  return [String(artifact.bytes), artifact.sha256, snapshot.sha256, snapshot.signatureSha256];
}

// The registry checks the expected pointer and the verified snapshot under the same lock.
function transition(root, action, candidate, expected, snapshot, options) {
  const script = 'source "$1" || exit 70; verifier=$2; ' +
    'artifact_bytes=$8; artifact_sha=$9; manifest_sha=${10}; signature_sha=${11}; ' +
    'verify() { "$BASH" "$verifier" "$1" "$artifact_bytes" "$artifact_sha" "$manifest_sha" "$signature_sha"; }; ' +
    'oc_registry_transition "$3" "$4" "$5" verify "$6" "$7"';
  const result = bash(options, script, [REGISTRY, SLOT_VERIFY, root, action, candidate ?? '',
    expected.active ?? 'null', expected.previous ?? 'null', ...snapshotArgs(snapshot)]);
  const status = result.stdout.trim().split('\n').pop();
  return /^(OK|NOOP|COMMITTED_RECOVER|ERR_[A-Z_]+)$/.test(status) ? status : 'ERR_REGISTRY';
}

// Reads a persisted slot and re-verifies its signature, revocation and metadata.
// The payload hash is checked by slot-verify.sh under the registry lock at activation.
function inspectSlot(root, id, options) {
  if (!SLOT_ID.test(id ?? '')) fail('ERR_INTEGRITY', 'id');
  const dir = join(root, 'slots', id);
  assertPrivateDir(dir);
  let loaded, signatureBytes;
  try {
    signatureBytes = readSmall(join(dir, 'manifest.sig'), 256);
    loaded = loadManifest(readSmall(join(dir, 'manifest.json'), MAX_MANIFEST_BYTES),
      signatureBytes.toString('utf8'), options.trust);
  } catch (error) {
    if (error.code === 'ERR_REVOKED') throw error;
    fail('ERR_INTEGRITY', error.code ?? 'slot');
  }
  const artifact = loaded.manifest.artifact;
  if (!id.startsWith(`${loaded.sha256.slice(0, 16)}-`)) fail('ERR_INTEGRITY', 'id');
  const meta = readSmall(join(dir, 'payload.meta'), 256).toString('utf8');
  if (meta !== `bytes=${artifact.bytes}\nsha256=${artifact.sha256}\n`) fail('ERR_INTEGRITY', 'meta');
  return { ...loaded, signatureSha256: sha256(signatureBytes), dir };
}

function checkFreeSpace(root, bytes, options) {
  let free;
  try {
    const st = statfsSync(root);
    free = Number(st.bavail) * Number(st.bsize);
  } catch { fail('ERR_LIMITS', 'espacio no estimable'); }
  // Initial budget: 2 GiB free, or staged copy + extracted image + margin when larger.
  const needed = Math.max(options.minFreeBytes ?? 2 * GiB, bytes * 3);
  if (!(free >= needed)) fail('ERR_LIMITS', 'espacio');
}

function newId(manifestSha256) {
  return `${manifestSha256.slice(0, 16)}-${Array.from(randomBytes(8), (b) => ALPHABET[b % 62]).join('')}`;
}

// Verifies signature, size and hash of a local source, then imports into a private staging
// directory and moves it to slots/<id>. The registry is not touched here.
function stage(root, options, gate) {
  const source = options.source?.dir;
  if (typeof source !== 'string' || !options.backend) fail('ERR_BLOCKED');
  // Read once: the bytes that were verified are the bytes that get persisted.
  const manifestBytes = readSmall(join(source, 'manifest.json'), MAX_MANIFEST_BYTES);
  const signatureBytes = readSmall(join(source, 'manifest.sig'), 256);
  const loaded = loadManifest(manifestBytes, signatureBytes.toString('utf8'), options.trust);
  const early = gate(loaded);
  if (early) return { early };
  const artifact = loaded.manifest.artifact;
  checkFreeSpace(root, artifact.bytes, options);

  const id = newId(loaded.sha256);
  const dir = join(root, 'staging', id);
  mkdirSync(dir, { mode: 0o700 });
  chmodSync(dir, 0o700);
  try {
    const copied = copyVerified(join(source, artifact.name), join(dir, 'artifact.bin'), artifact.bytes);
    if (copied.bytes !== artifact.bytes) fail('ERR_SIZE');
    if (copied.sha256 !== artifact.sha256) fail('ERR_HASH');
    // Only bytes that passed size and hash reach the backend.
    writeNew(join(dir, 'manifest.json'), manifestBytes);
    writeNew(join(dir, 'manifest.sig'), signatureBytes);
    writeNew(join(dir, 'payload.meta'), `bytes=${artifact.bytes}\nsha256=${artifact.sha256}\n`);
    try {
      options.backend.importArtifact({
        artifactPath: join(dir, 'artifact.bin'), destination: dir, manifest: structuredClone(loaded.manifest),
      });
    } catch { fail('ERR_IMPORT'); }
    if (options.backend.smoke(dir) !== true) fail('ERR_SMOKE');
    renameSync(dir, join(root, 'slots', id));
  } catch (error) {
    removeOwned(root, dir);
    throw error;
  }
  return { id, loaded: { ...loaded, signatureSha256: sha256(signatureBytes) } };
}

function prepareState(root, generation) {
  try {
    mkdirPrivate(join(root, 'state', String(generation)));
  } catch { fail('ERR_STATE_DIR'); }
}

function supervisedWorkspace(path, options) {
  // `termux` is injected by tests only. PRODUCTION has no such field, so shipped code always
  // validates against the real Termux prefix and private home.
  const base = options.termux ?? TERMUX;
  const prefix = base + '/usr/bin';
  const script = 'source "$1" || exit 1; ' +
    'home=$("$3/realpath" -e -- "$4") || exit 1; ' +
    '[[ $home == "$4" || $home == /data/user/0/com.termux/files/home ]] || exit 1; ' +
    'oc_workspace_directory "$home" "$3/stat" && oc_workspace_snapshot "$2" "$home" "$3/stat" || exit 1; ' +
    'printf "%s\\n%s\\n" "$oc_workspace_path" "$oc_workspace_identity"';
  const result = bash({ ...options, bash: prefix + '/bash' }, script, [WORKSPACE, path, prefix, base + '/home']);
  if (result.status !== 0) fail('ERR_PATH');
  const [workspace, identity] = result.stdout.trimEnd().split('\n');
  return { workspace, identity };
}

function openSupervised(path, options) {
  const { root, backend } = options;
  assertPrivateDir(root);
  assertPrivateDir(join(root, 'state'));
  const { workspace, identity } = supervisedWorkspace(path, options);
  const { active } = readRegistry(root, options);
  if (active === null) fail('ERR_NO_SLOT');
  const slot = inspectSlot(root, active, options);
  const verified = bash(options, '"$BASH" "$@"', [SLOT_VERIFY, slot.dir, ...snapshotArgs(slot)]);
  if (verified.status !== 0) fail('ERR_INTEGRITY');

  const generation = slot.manifest.stateGeneration;
  prepareState(root, generation);
  const directory = join(root, 'state', String(generation), 'projects');
  mkdirPrivate(directory);
  const state = join(directory, sha256(workspace));
  mkdirPrivate(state);
  const marker = join(state, '.termuxoc-state');
  try { writeNew(marker, 'supervised-v1\n'); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (readSmall(marker, 32).toString('utf8') !== 'supervised-v1\n') fail('ERR_STATE_DIR');
  return backend.open(slot.dir, workspace, state, () => {
    const current = supervisedWorkspace(workspace, options);
    if (current.workspace !== workspace || current.identity !== identity) fail('ERR_CHANGED', 'proyecto');
    assertPrivateDir(state);
  });
}

function commit(root, action, id, snapshot, expected, options) {
  const created = action === 'install' || action === 'update';
  if (snapshot) {
    try {
      prepareState(root, snapshot.manifest.stateGeneration);
    } catch (error) {
      if (created) removeOwned(root, join(root, 'slots', id));
      throw error;
    }
  }
  const status = transition(root, action, id, expected, snapshot, options);
  if (!COMMITTED.has(status) && status !== 'NOOP') {
    // A confirmed rejection never publishes this invocation's new slot. A rollback target
    // already belongs to the repository and an unknown registry outcome is kept for recovery.
    if (created && REJECTED_BEFORE_COMMIT.has(status)) {
      removeOwned(root, join(root, 'slots', id));
    }
    fail(status);
  }
  const warnings = status === 'COMMITTED_RECOVER' ? ['COMMITTED_RECOVER'] : [];
  if (status === 'NOOP') return { status, ...expected, warnings };
  return { status, active: id, previous: expected.active, warnings };
}

function installOrUpdate(root, action, options) {
  const registry = readRegistry(root, options);
  let current = null;
  if (action === 'install') {
    if (registry.active !== null) fail('ERR_ALREADY_INSTALLED');
  } else {
    if (registry.active === null) fail('ERR_NO_SLOT');
    try { current = inspectSlot(root, registry.active, options); } catch (error) {
      if (error.code !== 'ERR_REVOKED') fail('ERR_ACTIVE_INVALID', error.code);
      // A revoked active slot may only be replaced by a valid manifest with a strictly higher
      // sequence. Its signature is still verified; only the revocation check is skipped, and
      // only to read its sequence. It is never activated again.
      try { current = { ...inspectSlot(root, registry.active, { ...options, trust: { ...options.trust, revoked: [] } }), revoked: true }; } catch (inner) {
        fail('ERR_ACTIVE_INVALID', inner.code);
      }
    }
  }
  const staged = stage(root, options, (loaded) => {
    if (!current) return null;
    if (loaded.sha256 === current.sha256 && !current.revoked) return 'NOOP';
    if (loaded.manifest.sequence <= current.manifest.sequence) fail('ERR_DOWNGRADE');
    return null;
  });
  if (staged.early) {
    prepareState(root, current.manifest.stateGeneration);
    return { status: staged.early, ...registry, warnings: [] };
  }
  return commit(root, action, staged.id, staged.loaded, registry, options);
}

function rollback(root, options) {
  const registry = readRegistry(root, options);
  if (registry.active === null || registry.previous === null) fail('ERR_NO_SLOT');
  const target = inspectSlot(root, registry.previous, options);
  if (!options.backend) fail('ERR_SMOKE');
  const verified = bash(options, '"$BASH" "$@"', [SLOT_VERIFY, target.dir, ...snapshotArgs(target)]);
  if (verified.status !== 0) fail('ERR_INTEGRITY');
  if (options.backend.smoke(target.dir) !== true) fail('ERR_SMOKE');
  return commit(root, 'rollback', registry.previous, target, registry, options);
}

function uninstall(root, options) {
  // Only the active pointer is removed. Slots, state generations and projects stay.
  return commit(root, 'uninstall', null, undefined, readRegistry(root, options), options);
}

// options = { root, trust: { keys, revoked }, backend: { importArtifact, smoke }, source: { dir },
//             bash?, minFreeBytes?, termux? (tests only: replaces the Termux files root) }
export function runLifecycle(action, options) {
  try {
    if (typeof options?.root !== 'string' || !options.trust) fail('ERR_BLOCKED');
    ensureLayout(options.root);
    switch (action) {
      case 'install': case 'update': return { ok: true, ...installOrUpdate(options.root, action, options) };
      case 'rollback': return { ok: true, ...rollback(options.root, options) };
      case 'uninstall': return { ok: true, ...uninstall(options.root, options) };
      default: return fail('ERR_ACTION');
    }
  } catch (error) {
    if (error instanceof LifecycleError) return { ok: false, status: error.code, detail: error.message };
    throw error;
  }
}

// Laboratory entry for a pinned HTTPS source. The local lifecycle revalidates the signed
// files and re-reads the registry after the download, before a candidate can be activated.
export async function runHttpsLifecycle(action, config, options, transport = {}) {
  let result;
  try {
    if (action !== 'install' && action !== 'update') fail('ERR_ACTION');
    if (typeof options?.root !== 'string' || !options.trust || !options.backend) fail('ERR_BLOCKED');
    return await withHttpsRelease(config, options.trust, (source) => {
      result = runLifecycle(action, { ...options, source });
      return result;
    }, {
      ...transport,
      minFreeBytes: options.minFreeBytes,
      tempRoot: join(options.root, 'staging'),
      checkManifest: () => ensureLayout(options.root),
    });
  } catch (error) {
    if (error instanceof LifecycleError) {
      if (result && error.code === 'ERR_SOURCE_CLEANUP') {
        return result.ok ? { ...result, warnings: [...result.warnings, error.code] } : result;
      }
      return { ok: false, status: error.code, detail: error.message };
    }
    throw error;
  }
}

export function listSlots(root) {
  return readdirSync(join(root, 'slots')).filter((name) => SLOT_ID.test(name)).sort();
}

const USAGE = 'Uso: oc-termux open --workspace RUTA | update | rollback | uninstall';
export const EXIT = Object.freeze({ OK: 0, USAGE: 2, BLOCKED: 4, FAILED: 6 });

// Public command entry. `environment` is PRODUCTION in the shipped CLI and is not read from
// arguments, files or variables. Tests inject a laboratory environment.
export function main(argv, environment = PRODUCTION, io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
}) {
  const open = argv.length === 2 && argv[0] === 'open' && argv[1] !== '';
  if (!open && (argv.length !== 1 || !['update', 'rollback', 'uninstall'].includes(argv[0]))) {
    io.err(`${USAGE}\n`);
    return EXIT.USAGE;
  }
  const missing = ['root', 'trust', 'backend', 'source'].filter((key) => !environment?.[key]);
  if (missing.length > 0) {
    io.err(`BLOCKED: acceso de producción cerrado (faltan ${missing.join(', ')}).\n`);
    return EXIT.BLOCKED;
  }
  if (open) {
    if (typeof environment.backend.open !== 'function') {
      io.err('BLOCKED: falta el adaptador de apertura supervisada.\n');
      return EXIT.BLOCKED;
    }
    try {
      return openSupervised(argv[1], environment);
    } catch (error) {
      io.err((error instanceof LifecycleError ? error.code : 'ERR_OPEN') + '\n');
      return EXIT.FAILED;
    }
  }
  const result = runLifecycle(argv[0], environment);
  if (!result.ok) {
    io.err(`${result.status}\n`);
    return EXIT.FAILED;
  }
  io.out(`${result.status}\n`);
  return EXIT.OK;
}
