import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const verifier = fileURLToPath(new URL("../tools/verify-guest.mjs", import.meta.url));
const oci = "application/vnd.oci.image.";

function runFixture(context, { user = "10001:10001", tampered = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "termuxoc-oci-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const blobs = join(root, "blobs", "sha256");
  mkdirSync(blobs, { recursive: true });
  function writeBlob(mediaType, bytes) {
    const hash = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(blobs, hash), bytes);
    return { mediaType, digest: `sha256:${hash}`, size: bytes.length };
  }
  const tarLayer = Buffer.alloc(1024);
  const layerBytes = gzipSync(tarLayer);
  const layer = writeBlob(oci + "layer.v1.tar+gzip", layerBytes);
  const config = writeBlob(oci + "config.v1+json", Buffer.from(JSON.stringify({
    os: "linux",
    architecture: "arm64",
    config: {
      User: user,
      WorkingDir: "/workspace",
      Entrypoint: ["/usr/local/libexec/oc-termux-lab"],
      Cmd: ["--self-test"],
    },
    rootfs: {
      type: "layers",
      diff_ids: [`sha256:${createHash("sha256").update(tarLayer).digest("hex")}`],
    },
  })));
  const manifest = writeBlob(oci + "manifest.v1+json", Buffer.from(JSON.stringify({
    schemaVersion: 2, config, layers: [layer],
  })));
  if (tampered) writeFileSync(join(blobs, layer.digest.slice(7)), Buffer.alloc(layer.size));
  writeFileSync(join(root, "oci-layout"), JSON.stringify({ imageLayoutVersion: "1.0.0" }));
  writeFileSync(join(root, "index.json"), JSON.stringify({ schemaVersion: 2, manifests: [manifest] }));
  const archive = join(root, "guest.oci.tar");
  execFileSync("tar", ["-cf", archive, "-C", root, "oci-layout", "index.json", "blobs"]);
  const result = spawnSync(process.execPath, [verifier, archive], { encoding: "utf8", timeout: 15_000 });
  assert.ifError(result.error);
  return { config, manifest, result };
}

test("el verificador comprueba los digests del layout OCI ARM64", (context) => {
  const { config, manifest, result } = runFixture(context);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.configDigest, config.digest);
  assert.equal(report.manifestDigest, manifest.digest);
});

test("el verificador rechaza una capa OCI alterada", (context) => {
  const { result } = runFixture(context, { tampered: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Blob OCI alterado o truncado/);
});

test("el verificador rechaza un invitado configurado como root", (context) => {
  const { result } = runFixture(context, { user: "0:0" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Configuración del invitado inválida/);
});
