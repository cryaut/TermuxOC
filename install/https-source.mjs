import { createHash } from 'node:crypto';
import { mkdtemp, open, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { addAbortSignal } from 'node:stream';
import { rootCertificates } from 'node:tls';
import { LifecycleError, MAX_ARTIFACT_BYTES, MAX_MANIFEST_BYTES, loadManifest } from './manifest.mjs';

const MAX_SIGNATURE_BYTES = 256;
const MAX_TRANSFER_BYTES = MAX_MANIFEST_BYTES + MAX_SIGNATURE_BYTES + MAX_ARTIFACT_BYTES;
const MAX_TIME_MS = 15 * 60_000;
const TRANSIENT_STATUS = new Set([408, 502, 503, 504]);
const TRANSIENT_ERRORS = new Set(['ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'EPIPE', 'ETIMEDOUT', 'ERR_STREAM_PREMATURE_CLOSE']);
const error = (code, detail) => new LifecycleError(code, detail);

function httpsUrl(text) {
  let url;
  try { url = new URL(text); } catch { throw error('ERR_SOURCE', 'URL'); }
  if (typeof text !== 'string' || text.length > 2048 || url.href !== text || url.protocol !== 'https:' ||
      url.username || url.password || text.includes('?') || text.includes('#')) throw error('ERR_SOURCE', 'URL');
  return url;
}

function validateConfig(config) {
  const manifestUrl = httpsUrl(config?.manifestUrl);
  const signatureUrl = httpsUrl(config?.signatureUrl);
  if (manifestUrl.href === signatureUrl.href || !Array.isArray(config.artifactOrigins) ||
      config.artifactOrigins.length === 0) throw error('ERR_SOURCE', 'configuración HTTPS');
  const origins = new Set();
  for (const origin of config.artifactOrigins) {
    if (typeof origin !== 'string' || httpsUrl(origin + '/').origin !== origin) throw error('ERR_SOURCE', 'origen');
    origins.add(origin);
  }
  return { manifestUrl, signatureUrl, origins };
}

function bounded(value, max) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw error('ERR_LIMITS', 'presupuesto');
  return value;
}

// Native HTTPS does not follow redirects. Use an independent connection with explicit
// certificate validation and public roots, including when the caller has configured a proxy.
function requestHttps(url, { signal }) {
  return new Promise((resolve, reject) => {
    get(url, {
      agent: false, ca: rootCertificates, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      headers: { 'accept-encoding': 'identity' }, maxHeaderSize: 16 * 1024, signal,
    }, resolve).once('error', reject);
  });
}

function checkResponse(response, maxBytes) {
  const status = response.statusCode;
  if (status >= 300 && status < 400) throw error('ERR_REDIRECT');
  if (status !== 200) throw error('ERR_HTTP', String(status));
  const encoding = response.headers['content-encoding'];
  if (encoding !== undefined && encoding !== 'identity') throw error('ERR_SOURCE', 'codificación HTTP');
  const length = response.headers['content-length'];
  if (length !== undefined && (typeof length !== 'string' || !/^\d{1,16}$/.test(length) ||
      Number(length) > maxBytes)) throw error('ERR_SIZE');
  return length === undefined ? undefined : Number(length);
}

function timeLeft(context) {
  const remaining = Math.ceil(context.deadline - performance.now());
  if (remaining < 1) throw error('ERR_TIMEOUT');
  return remaining;
}

// A retry starts from byte zero. Both attempts share the transfer budget and the deadline.
async function download(url, limit, context, destination) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const remaining = timeLeft(context);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(remaining, context.attemptMs));
    let response, file;
    try {
      response = await context.request(url, { signal: controller.signal });
      addAbortSignal(controller.signal, response);
      const contentLength = checkResponse(response, limit);
      if (destination && contentLength !== undefined && contentLength !== limit) throw error('ERR_SIZE');
      const chunks = [];
      const hash = createHash('sha256');
      let bytes = 0;
      if (destination) file = await open(destination, 'w', 0o600);
      for await (const chunk of response) {
        timeLeft(context);
        bytes += chunk.length;
        context.bytesLeft -= chunk.length;
        if (context.bytesLeft < 0) throw error('ERR_LIMITS', 'descarga acumulada');
        if (bytes > (contentLength ?? limit)) throw error('ERR_SIZE');
        if (file) {
          hash.update(chunk);
          await file.writeFile(chunk);
        } else {
          chunks.push(chunk);
        }
      }
      timeLeft(context);
      if (controller.signal.aborted) throw error('ERR_TIMEOUT');
      if (response.complete === false) throw error('ERR_NETWORK', 'transferencia incompleta');
      if (contentLength !== undefined && bytes !== contentLength) throw error('ERR_SIZE');
      return file ? { bytes, sha256: hash.digest('hex') } : Buffer.concat(chunks, bytes);
    } catch (cause) {
      timeLeft(context);
      if (controller.signal.aborted && remaining <= context.attemptMs) throw error('ERR_TIMEOUT');
      const transient = controller.signal.aborted || TRANSIENT_ERRORS.has(cause.code) ||
        cause.code === 'ERR_NETWORK' || (cause.code === 'ERR_HTTP' && TRANSIENT_STATUS.has(response?.statusCode));
      if (transient && attempt === 1) continue;
      if (controller.signal.aborted) throw error('ERR_TIMEOUT');
      if (cause instanceof LifecycleError) throw cause;
      // Local write errors and TLS errors are permanent. Do not echo URLs or transport diagnostics.
      if (transient) throw error('ERR_NETWORK', 'conexión interrumpida');
      throw error('ERR_SOURCE', 'lectura HTTPS o escritura local');
    } finally {
      clearTimeout(timeout);
      response?.destroy();
      if (file) await localIO(file.close());
    }
  }
}

async function localIO(operation) {
  try { return await operation; } catch { throw error('ERR_SOURCE', 'directorio temporal'); }
}

// config contains the two pinned URLs and an explicit array of allowed artifact origins.
// consume({dir}) may be asynchronous. The verified local files exist only during that call.
// An injected request(url, {signal}) must abort on signal and return a binary HTTP Readable.
// checkManifest(loaded) can reject a release before downloading its artifact. tempRoot selects
// the scratch filesystem. timeoutMs, attemptTimeoutMs and maxTransferBytes can tighten limits.
export async function withHttpsRelease(config, trust, consume, options = {}) {
  const { manifestUrl, signatureUrl, origins } = validateConfig(config);
  const timeoutMs = bounded(options.timeoutMs ?? MAX_TIME_MS, MAX_TIME_MS);
  const context = {
    request: options.request ?? requestHttps,
    deadline: performance.now() + timeoutMs,
    attemptMs: bounded(options.attemptTimeoutMs ?? 5 * 60_000, MAX_TIME_MS),
    bytesLeft: bounded(options.maxTransferBytes ?? MAX_TRANSFER_BYTES, MAX_TRANSFER_BYTES),
  };
  const manifest = await download(manifestUrl, MAX_MANIFEST_BYTES, context);
  const signature = await download(signatureUrl, MAX_SIGNATURE_BYTES, context);
  const loaded = loadManifest(manifest, signature.toString('utf8'), trust);
  const { name, url, bytes, sha256 } = loaded.manifest.artifact;
  const artifactUrl = httpsUrl(url);
  if (!origins.has(artifactUrl.origin)) throw error('ERR_SOURCE', 'origen del artefacto');
  if (['manifest.json', 'manifest.sig'].includes(name.toLowerCase()) ||
      (process.platform === 'win32' && (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) || name.endsWith('.')))) {
    throw error('ERR_SOURCE', 'nombre reservado');
  }
  if (bytes > context.bytesLeft) throw error('ERR_LIMITS', 'descarga acumulada');
  await options.checkManifest?.(loaded);
  const parent = resolve(options.tempRoot ?? tmpdir());
  const minFreeBytes = bounded(options.minFreeBytes ?? 2 * 1024 ** 3, Number.MAX_SAFE_INTEGER);
  let space;
  try { space = await statfs(parent, { bigint: true }); } catch { throw error('ERR_LIMITS', 'espacio no estimable'); }
  if (space.bavail * space.bsize < BigInt(Math.max(minFreeBytes, bytes * 3))) throw error('ERR_LIMITS', 'espacio');
  timeLeft(context);
  const dir = await localIO(mkdtemp(join(parent, 'termuxoc-https-')));
  let failed = false;
  try {
    const partial = join(dir, '.partial');
    const received = await download(artifactUrl, bytes, context, partial);
    if (received.bytes !== bytes) throw error('ERR_SIZE');
    if (received.sha256 !== sha256) throw error('ERR_HASH');
    await localIO(rename(partial, join(dir, name)));
    await localIO(writeFile(join(dir, 'manifest.json'), manifest, { mode: 0o600, flag: 'wx' }));
    await localIO(writeFile(join(dir, 'manifest.sig'), signature, { mode: 0o600, flag: 'wx' }));
    timeLeft(context);
    return await consume({ dir });
  } catch (cause) {
    failed = true;
    throw cause;
  } finally {
    try { await rm(dir, { recursive: true, force: true }); } catch {
      if (!failed) throw error('ERR_SOURCE_CLEANUP', 'directorio temporal');
    }
  }
}
