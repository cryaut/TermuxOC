import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { withHttpsRelease } from '../install/https-source.mjs';
import { LifecycleError, MAX_MANIFEST_BYTES } from '../install/manifest.mjs';
import { baseManifest, labKeys, sha256, signText } from './lab-fixtures.mjs';

const config = {
  manifestUrl: 'https://releases.invalid/v1/manifest.json',
  signatureUrl: 'https://releases.invalid/v1/manifest.sig',
  artifactOrigins: ['https://example.invalid'],
};

function response(body, statusCode = 200, headers = {}) {
  const stream = Readable.from(Buffer.isBuffer(body) ? [body] : body);
  return Object.assign(stream, { statusCode, headers });
}

async function fixture(t, changes = {}) {
  const tempRoot = await mkdtemp(join(tmpdir(), 'termuxoc-test-source-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const { publicKey, privateKey } = labKeys();
  const artifact = Buffer.from('guest');
  const description = baseManifest();
  Object.assign(description.artifact, changes);
  const manifest = Buffer.from(JSON.stringify(description));
  const signature = Buffer.from(signText(manifest, privateKey));
  const trust = { keys: [publicKey], revoked: [] };
  const bodies = new Map([[config.manifestUrl, manifest], [config.signatureUrl, signature], [description.artifact.url, artifact]]);
  const calls = [];
  const request = async (url) => {
    calls.push(url.href);
    assert.ok(bodies.has(url.href), 'URL inesperada');
    const body = bodies.get(url.href);
    return typeof body === 'function' ? body() : response(body);
  };
  const run = (consume, options = {}) => withHttpsRelease(config, trust, consume, { tempRoot, request, minFreeBytes: 1, ...options });
  return { tempRoot, manifest, signature, artifact, trust, description, bodies, calls, run };
}

const never = () => assert.fail('no debe llegar al consumidor');
const code = (expected) => (e) => e instanceof LifecycleError && e.code === expected;

test('entrega los mismos bytes firmados y elimina el temporal al terminar el consumidor asíncrono', async (t) => {
  const f = await fixture(t);
  const value = await f.run(async ({ dir }) => {
    assert.equal((await stat(dir)).isDirectory(), true);
    if (process.platform !== 'win32') assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.deepEqual((await readdir(dir)).sort(), ['guest.oci.tar', 'manifest.json', 'manifest.sig']);
    for (const [name, bytes] of [['manifest.json', f.manifest], ['manifest.sig', f.signature], ['guest.oci.tar', f.artifact]]) {
      assert.deepEqual(await readFile(join(dir, name)), bytes);
    }
    return 42;
  }, { checkManifest: ({ sha256: digest }) => {
    assert.equal(digest, sha256(f.manifest));
    assert.deepEqual(f.calls, [config.manifestUrl, config.signatureUrl]);
  } });
  assert.equal(value, 42);
  assert.deepEqual(await readdir(f.tempRoot), []);
  await assert.rejects(f.run(() => { throw new Error('consumidor'); }), /consumidor/);
  assert.deepEqual(await readdir(f.tempRoot), []);
});

test('rechaza configuración ambigua y credenciales antes de una solicitud', async () => {
  for (const changes of [
    { manifestUrl: 'http://releases.invalid/m' }, { signatureUrl: 'https://u:p@releases.invalid/s' },
    { signatureUrl: 'https://releases.invalid/s?' }, { manifestUrl: 'https://releases.invalid/m#' },
    { manifestUrl: config.signatureUrl }, { artifactOrigins: [] }, { artifactOrigins: ['https://example.invalid/assets'] },
  ]) {
    await assert.rejects(withHttpsRelease({ ...config, ...changes }, {}, never, { request: never }), code('ERR_SOURCE'));
  }
});

test('la firma, la revocación, el origen, la política y el espacio se comprueban antes del artefacto', async (t) => {
  for (const scenario of ['firma', 'revocado', 'host', 'puerto', 'nombre', 'política', 'espacio']) {
    const changes = scenario === 'host' ? { url: 'https://other.invalid/a' } :
      scenario === 'puerto' ? { url: 'https://example.invalid:8443/a' } :
      scenario === 'nombre' ? { name: 'manifest.json' } : {};
    const f = await fixture(t, changes);
    const options = {};
    let expected = 'ERR_SOURCE';
    if (scenario === 'firma') { f.bodies.set(config.signatureUrl, Buffer.from('bad')); expected = 'ERR_SIGNATURE'; }
    if (scenario === 'revocado') { f.trust.revoked.push(sha256(f.manifest)); expected = 'ERR_REVOKED'; }
    if (scenario === 'política') { options.checkManifest = () => { throw new LifecycleError('ERR_DOWNGRADE'); }; expected = 'ERR_DOWNGRADE'; }
    if (scenario === 'espacio') { options.minFreeBytes = Number.MAX_SAFE_INTEGER; expected = 'ERR_LIMITS'; }
    await assert.rejects(f.run(never, options), code(expected), scenario);
    assert.deepEqual(f.calls, [config.manifestUrl, config.signatureUrl], scenario);
    assert.deepEqual(await readdir(f.tempRoot), []);
  }
});

test('una redirección se rechaza y cierra el cuerpo en cualquiera de los tres recursos', async (t) => {
  for (const index of [0, 1, 2]) {
    const f = await fixture(t);
    const urls = [...f.bodies.keys()];
    const redirect = response(Buffer.from('ignore'), 302, { location: 'https://example.invalid/next' });
    f.bodies.set(urls[index], () => redirect);
    await assert.rejects(f.run(never), code('ERR_REDIRECT'));
    assert.deepEqual(f.calls, urls.slice(0, index + 1));
    assert.equal(redirect.destroyed, true);
    assert.deepEqual(await readdir(f.tempRoot), []);
  }
});

test('rechaza tamaños, hash, codificación y HTTP permanente sin reintentos', async (t) => {
  for (const [which, body, status, headers, expected] of [
    [0, Buffer.alloc(MAX_MANIFEST_BYTES + 1), 200, {}, 'ERR_SIZE'],
    [1, Buffer.alloc(257), 200, {}, 'ERR_SIZE'],
    [2, Buffer.from('gu'), 200, {}, 'ERR_SIZE'],
    [2, Buffer.from('guests'), 200, {}, 'ERR_SIZE'],
    [2, Buffer.from('parer'), 200, {}, 'ERR_HASH'],
    [2, Buffer.from('guest'), 200, { 'content-length': '600' }, 'ERR_SIZE'],
    [2, Buffer.from('guest'), 200, { 'content-encoding': 'gzip' }, 'ERR_SOURCE'],
    [2, Buffer.from('guest'), 404, {}, 'ERR_HTTP'],
  ]) {
    const f = await fixture(t);
    const urls = [...f.bodies.keys()];
    const stream = response(body, status, headers);
    f.bodies.set(urls[which], () => stream);
    await assert.rejects(f.run(never), code(expected));
    assert.deepEqual(f.calls, urls.slice(0, which + 1));
    assert.equal(stream.destroyed, true);
    assert.deepEqual(await readdir(f.tempRoot), []);
  }
});

function interrupted() {
  return response((async function* () {
    yield Buffer.from('gu');
    throw Object.assign(new Error('corte'), { code: 'ECONNRESET' });
  })());
}

test('un corte parcial reintenta desde cero y entrega un único artefacto completo', async (t) => {
  const f = await fixture(t);
  const url = f.description.artifact.url;
  const first = interrupted();
  let attempts = 0;
  f.bodies.set(url, () => ++attempts === 1 ? first : response(f.artifact));
  await f.run(async ({ dir }) => assert.deepEqual(await readFile(join(dir, 'guest.oci.tar')), f.artifact));
  assert.deepEqual(f.calls, [config.manifestUrl, config.signatureUrl, url, url]);
  assert.equal(first.destroyed, true);
  assert.deepEqual(await readdir(f.tempRoot), []);
});

test('el presupuesto de bytes incluye los datos recibidos en el intento interrumpido', async (t) => {
  const f = await fixture(t);
  let attempts = 0;
  f.bodies.set(f.description.artifact.url, () => ++attempts === 1 ? interrupted() : response(f.artifact));
  await assert.rejects(f.run(never, { maxTransferBytes: f.manifest.length + f.signature.length + f.artifact.length }), code('ERR_LIMITS'));
  assert.deepEqual(await readdir(f.tempRoot), []);
});

test('limita los reintentos transitorios y cierra la respuesta de error', async (t) => {
  const f = await fixture(t);
  const streams = [];
  f.bodies.set(config.manifestUrl, () => {
    const stream = response(Buffer.alloc(0), 503);
    streams.push(stream);
    return stream;
  });
  await assert.rejects(f.run(never), code('ERR_HTTP'));
  assert.deepEqual(f.calls, [config.manifestUrl, config.manifestUrl]);
  assert.ok(streams.every((s) => s.destroyed));
  assert.deepEqual(await readdir(f.tempRoot), []);
});

test('un error de certificado es definitivo y el diagnóstico omite el texto del transporte', async (t) => {
  const f = await fixture(t);
  let calls = 0;
  const request = async () => {
    calls++;
    throw Object.assign(new Error('diagnóstico privado de transporte'), { code: 'CERT_HAS_EXPIRED' });
  };
  await assert.rejects(f.run(never, { request }), (e) => code('ERR_SOURCE')(e) && !e.message.includes('privado'));
  assert.equal(calls, 1);
  assert.deepEqual(await readdir(f.tempRoot), []);
});

test('un intento que agota su plazo permite un segundo intento dentro del plazo total', async (t) => {
  const f = await fixture(t);
  let calls = 0;
  const request = async (url, { signal }) => {
    if (url.href === config.manifestUrl && ++calls === 1) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    return response(f.bodies.get(url.href));
  };
  assert.equal(await f.run(() => 'ok', { request, timeoutMs: 5000, attemptTimeoutMs: 150 }), 'ok');
  assert.equal(calls, 2);
  assert.deepEqual(await readdir(f.tempRoot), []);
});

test('el reloj total cancela una respuesta sin cabeceras y un cuerpo que deja de avanzar', async (t) => {
  for (const hang of ['cabeceras', 'cuerpo']) {
    const f = await fixture(t);
    let stream;
    let aborted = false;
    const request = async (url, { signal }) => {
      if (url.href !== f.description.artifact.url) return response(f.bodies.get(url.href));
      if (hang === 'cuerpo') {
        stream = Object.assign(new Readable({ read() {} }), { statusCode: 200, headers: {} });
        return stream;
      }
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        aborted = true;
        reject(signal.reason);
      }, { once: true }));
    };
    await assert.rejects(f.run(never, { request, timeoutMs: 300, attemptTimeoutMs: 10_000 }), code('ERR_TIMEOUT'));
    assert.ok(hang === 'cuerpo' ? stream.destroyed : aborted);
    assert.deepEqual(await readdir(f.tempRoot), []);
  }
});
