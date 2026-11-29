// Strict distribution manifest: bounded size, duplicate-free JSON, exact field
// sets and a detached Ed25519 signature checked against pinned keys.
// Only node:crypto is used. This module never reads keys from the environment.
import { createHash, verify } from 'node:crypto';

export const MAX_MANIFEST_BYTES = 65536;
export const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
export const MANIFEST_SCHEMA = 'oc-termux.manifest/1';

export class LifecycleError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

const fail = (code, detail) => { throw new LifecycleError(code, detail); };

const STRING_RE = /"(?:[^"\\\u0000-\u001f]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"/y;
const NUMBER_RE = /-?(?:0|[1-9][0-9]*)(?![0-9.eE])/y;
const LITERAL_RE = /true|false|null/y;

// JSON.parse accepts duplicate keys and fractions. This parser does not.
// Objects are prototype-less so that "__proto__" is an ordinary key.
export function parseStrictJson(text) {
  let i = 0;
  const syntax = () => fail('ERR_MANIFEST_SYNTAX');
  const skip = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
  const sticky = (re) => {
    re.lastIndex = i;
    const match = re.exec(text);
    if (!match) syntax();
    i = re.lastIndex;
    return match[0];
  };
  const value = (depth) => {
    if (depth > 8) syntax();
    skip();
    const c = text[i];
    if (c === '{') {
      i += 1;
      const object = Object.create(null);
      skip();
      if (text[i] === '}') { i += 1; return object; }
      for (;;) {
        skip();
        if (text[i] !== '"') syntax();
        const key = JSON.parse(sticky(STRING_RE));
        skip();
        if (text[i] !== ':') syntax();
        i += 1;
        if (key in object) syntax();
        object[key] = value(depth + 1);
        skip();
        const next = text[i];
        i += 1;
        if (next === '}') return object;
        if (next !== ',') syntax();
      }
    }
    if (c === '[') {
      i += 1;
      const array = [];
      skip();
      if (text[i] === ']') { i += 1; return array; }
      for (;;) {
        array.push(value(depth + 1));
        skip();
        const next = text[i];
        i += 1;
        if (next === ']') return array;
        if (next !== ',') syntax();
      }
    }
    if (c === '"') return JSON.parse(sticky(STRING_RE));
    if (c === '-' || (c >= '0' && c <= '9')) return Number(sticky(NUMBER_RE));
    return JSON.parse(sticky(LITERAL_RE));
  };
  const result = value(0);
  skip();
  if (i !== text.length) syntax();
  return result;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function exact(value, keys, where) {
  if (!isObject(value)) fail('ERR_MANIFEST_SCHEMA', where);
  const actual = Object.keys(value).sort();
  const wanted = [...keys].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail('ERR_MANIFEST_SCHEMA', `${where}: campos`);
  }
  return value;
}

function pattern(value, re, where) {
  if (typeof value !== 'string' || !re.test(value)) fail('ERR_MANIFEST_SCHEMA', where);
  return value;
}

function integer(value, min, max, where) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail('ERR_MANIFEST_SCHEMA', where);
  return value;
}

const REPO = /^[A-Za-z0-9._-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const SEMVER = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;
const VERSION = /^[0-9][0-9A-Za-z.+:~-]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export function validateManifest(m) {
  exact(m, ['schema', 'channel', 'issuer', 'installerVersion', 'sequence', 'upstream', 'backend', 'guest',
    'profiles', 'pageSizes', 'dependencies', 'artifact', 'provenance', 'license', 'stateGeneration'], 'manifest');
  if (m.schema !== MANIFEST_SCHEMA) fail('ERR_MANIFEST_SCHEMA', 'schema');
  // Only laboratory manifests exist until Android ARM64 evidence is approved.
  if (m.channel !== 'lab') fail('ERR_MANIFEST_SCHEMA', 'channel');
  pattern(m.issuer, REPO, 'issuer');
  pattern(m.installerVersion, SEMVER, 'installerVersion');
  integer(m.sequence, 1, 2 ** 31 - 1, 'sequence');
  integer(m.stateGeneration, 1, 1_000_000, 'stateGeneration');

  exact(m.upstream, ['repository', 'tag', 'commit'], 'upstream');
  pattern(m.upstream.repository, REPO, 'upstream.repository');
  pattern(m.upstream.tag, /^v[0-9]+\.[0-9]+\.[0-9]+$/, 'upstream.tag');
  pattern(m.upstream.commit, /^[0-9a-f]{40}$/, 'upstream.commit');

  exact(m.backend, ['name', 'version'], 'backend');
  if (m.backend.name !== 'proot-distro') fail('ERR_MANIFEST_SCHEMA', 'backend.name');
  pattern(m.backend.version, SEMVER, 'backend.version');

  exact(m.guest, ['arch', 'libc'], 'guest');
  if (m.guest.arch !== 'aarch64' || m.guest.libc !== 'glibc') fail('ERR_MANIFEST_SCHEMA', 'guest');

  // A distribution manifest must not list a profile before real Android evidence.
  if (!Array.isArray(m.profiles) || m.profiles.length !== 0) fail('ERR_MANIFEST_PROFILE');
  if (!Array.isArray(m.pageSizes) || m.pageSizes.length !== 1 || m.pageSizes[0] !== 4096) {
    fail('ERR_MANIFEST_SCHEMA', 'pageSizes');
  }

  if (!Array.isArray(m.dependencies) || m.dependencies.length < 1 || m.dependencies.length > 16) {
    fail('ERR_MANIFEST_SCHEMA', 'dependencies');
  }
  const names = new Set();
  for (const dependency of m.dependencies) {
    exact(dependency, ['name', 'min', 'maxTested'], 'dependency');
    pattern(dependency.name, /^[a-z0-9][a-z0-9+.-]{0,63}$/, 'dependency.name');
    pattern(dependency.min, VERSION, 'dependency.min');
    pattern(dependency.maxTested, VERSION, 'dependency.maxTested');
    if (names.has(dependency.name)) fail('ERR_MANIFEST_SCHEMA', 'dependency duplicada');
    names.add(dependency.name);
  }

  const a = exact(m.artifact, ['name', 'url', 'bytes', 'sha256', 'ociDigest'], 'artifact');
  pattern(a.name, /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/, 'artifact.name');
  if (typeof a.url !== 'string' || a.url.length > 512) fail('ERR_MANIFEST_SCHEMA', 'artifact.url');
  let url;
  try { url = new URL(a.url); } catch { fail('ERR_MANIFEST_SCHEMA', 'artifact.url'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.hostname ||
      url.href !== a.url) {
    fail('ERR_MANIFEST_SCHEMA', 'artifact.url');
  }
  integer(a.bytes, 1, MAX_ARTIFACT_BYTES, 'artifact.bytes');
  pattern(a.sha256, HEX64, 'artifact.sha256');
  pattern(a.ociDigest, /^sha256:[0-9a-f]{64}$/, 'artifact.ociDigest');

  pattern(m.provenance, /^[A-Za-z0-9._:/@-]{1,200}$/, 'provenance');
  pattern(m.license, /^[A-Za-z0-9.+-]{1,64}$/, 'license');
  return m;
}

// trust = { keys: KeyObject[] (Ed25519 public keys, pinned), revoked: Iterable<manifest sha256> }
export function verifySignature(manifestBytes, signatureText, keys) {
  const match = /^([A-Za-z0-9+/]{86}==)\n?$/.exec(signatureText);
  if (!match) fail('ERR_SIGNATURE', 'formato');
  const signature = Buffer.from(match[1], 'base64');
  if (signature.length !== 64 || signature.toString('base64') !== match[1] ||
      !Array.isArray(keys) || keys.length === 0) fail('ERR_SIGNATURE');
  for (const key of keys) {
    if (key?.type !== 'public' || key.asymmetricKeyType !== 'ed25519') continue;
    try {
      if (verify(null, manifestBytes, key, signature)) return;
    } catch { /* invalid key: try the next one */ }
  }
  fail('ERR_SIGNATURE');
}

// Order: size, signature over the exact bytes, then parse and schema.
// Nothing is parsed from bytes that were not signed by a pinned key.
export function loadManifest(manifestBytes, signatureText, trust) {
  if (!Buffer.isBuffer(manifestBytes) || manifestBytes.length === 0 || manifestBytes.length > MAX_MANIFEST_BYTES) {
    fail('ERR_MANIFEST_SYNTAX', 'tamaño');
  }
  verifySignature(manifestBytes, signatureText, trust?.keys);
  let text;
  try {
    // ignoreBOM keeps a BOM in the text so that the parser rejects it.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(manifestBytes);
  } catch { fail('ERR_MANIFEST_SYNTAX', 'utf-8'); }
  const manifest = validateManifest(parseStrictJson(text));
  const sha256 = createHash('sha256').update(manifestBytes).digest('hex');
  if (new Set(trust.revoked ?? []).has(sha256)) fail('ERR_REVOKED');
  return { manifest, sha256 };
}
