import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Laboratory key pair, generated per run. It is not a distribution key and is never written to disk.
export const labKeys = () => generateKeyPairSync("ed25519");

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export function baseManifest(overrides = {}) {
  const sha = sha256("guest");
  return {
    schema: "oc-termux.manifest/1", channel: "lab", issuer: "lab/termuxoc-synthetic", installerVersion: "0.0.1",
    sequence: 1,
    upstream: { repository: "anomalyco/opencode", tag: "v2.4.2", commit: "fc31a485317970bcf6be7b431a9830aaef875731" },
    backend: { name: "proot-distro", version: "5.10.3" },
    guest: { arch: "aarch64", libc: "glibc" },
    profiles: [], pageSizes: [4096],
    dependencies: [{ name: "proot", min: "5.1.107", maxTested: "5.1.107" }],
    artifact: { name: "guest.oci.tar", url: "https://example.invalid/guest.oci.tar", bytes: 5, sha256: sha, ociDigest: `sha256:${sha}` },
    provenance: "lab/synthetic", license: "MIT", stateGeneration: 1,
    ...overrides,
  };
}

export const signText = (bytes, privateKey) => sign(null, bytes, privateKey).toString("base64") + "\n";

// Writes a synthetic release (artifact, manifest.json, manifest.sig) into `dir`.
export function writeRelease(dir, privateKey, { sequence = 1, generation = 1, payload, mutate, raw } = {}) {
  mkdirSync(dir, { recursive: true });
  const bytes = payload ?? Buffer.from(`synthetic-guest-${sequence}`);
  writeFileSync(join(dir, "guest.oci.tar"), bytes);
  const digest = sha256(bytes);
  const manifest = baseManifest({
    sequence,
    stateGeneration: generation,
    artifact: {
      name: "guest.oci.tar", url: "https://example.invalid/guest.oci.tar",
      bytes: bytes.length, sha256: digest, ociDigest: `sha256:${digest}`,
    },
  });
  if (mutate) mutate(manifest);
  let text = JSON.stringify(manifest);
  if (raw) text = raw(text);
  const manifestBytes = Buffer.from(text);
  writeFileSync(join(dir, "manifest.json"), manifestBytes);
  writeFileSync(join(dir, "manifest.sig"), signText(manifestBytes, privateKey));
  return { manifestSha256: sha256(manifestBytes), artifactSha256: digest };
}
