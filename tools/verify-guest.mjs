import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";

const maxBytes = 512 * 1024 * 1024;
const maxMetadata = 1024 * 1024;
const manifestType = "application/vnd.oci.image.manifest.v1+json";
const configType = "application/vnd.oci.image.config.v1+json";
const layerType = "application/vnd.oci.image.layer.v1.tar+gzip";
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const tarOptions = { maxBuffer: maxMetadata, timeout: 60_000 };

function requireValid(ok, message) {
  if (!ok) throw new Error(message);
}

async function verifyBlob(archive, name, descriptor) {
  const child = spawn("tar", ["-xOf", archive, "--", name], {
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 60_000,
  });
  const finished = once(child, "close");
  const hash = createHash("sha256");
  let size = 0;
  for await (const bytes of child.stdout) {
    size += bytes.length;
    if (size > descriptor.size) {
      child.kill();
      break;
    }
    hash.update(bytes);
  }
  const [code] = await finished;
  requireValid(code === 0 && size === descriptor.size
    && `sha256:${hash.digest("hex")}` === descriptor.digest, "Blob OCI alterado o truncado");
}

async function main() {
  requireValid(process.argv.length === 3, "Uso: node tools/verify-guest.mjs ARCHIVO_OCI");
  const archive = resolve(process.argv[2]);
  const { size } = await stat(archive);
  requireValid(size > 0 && size <= maxBytes, "Tamaño de archivo OCI fuera del presupuesto");
  const names = execFileSync("tar", ["-tf", archive], tarOptions).toString("utf8").trimEnd().split(/\r?\n/);
  requireValid(names.length <= 40 && new Set(names).size === names.length, "Entradas OCI duplicadas o excesivas");
  const entries = new Set(names);
  const readJson = (name) => {
    requireValid(entries.delete(name), "Falta una entrada OCI requerida");
    return JSON.parse(execFileSync("tar", ["-xOf", archive, "--", name], tarOptions).toString("utf8"));
  };
  const verifyDescriptor = async (descriptor, mediaType, maxSize) => {
    requireValid(descriptor?.mediaType === mediaType && digestPattern.test(descriptor.digest)
      && Number.isSafeInteger(descriptor.size) && descriptor.size > 0 && descriptor.size <= maxSize,
    "Descriptor OCI inválido");
    const name = `blobs/sha256/${descriptor.digest.slice(7)}`;
    requireValid(entries.has(name), "Falta un blob OCI");
    await verifyBlob(archive, name, descriptor);
    return name;
  };

  requireValid(readJson("oci-layout").imageLayoutVersion === "1.0.0", "Versión OCI no admitida");
  const index = readJson("index.json");
  requireValid(index.schemaVersion === 2 && Array.isArray(index.manifests)
    && index.manifests.length === 1, "Se esperaba un único manifiesto OCI");
  const descriptor = index.manifests[0];
  const manifest = readJson(await verifyDescriptor(descriptor, manifestType, maxMetadata));
  requireValid(manifest.schemaVersion === 2 && Array.isArray(manifest.layers)
    && manifest.layers.length > 0 && manifest.layers.length <= 32, "Capas OCI inválidas");
  const config = readJson(await verifyDescriptor(manifest.config, configType, maxMetadata));
  const settings = config.config;
  requireValid(config.os === "linux" && config.architecture === "arm64"
    && settings?.User === "10001:10001" && settings.WorkingDir === "/workspace"
    && JSON.stringify(settings.Entrypoint) === '["/usr/local/libexec/oc-termux-lab"]'
    && JSON.stringify(settings.Cmd) === '["--self-test"]', "Configuración del invitado inválida");
  requireValid(config.rootfs?.type === "layers"
    && Array.isArray(config.rootfs.diff_ids) && config.rootfs.diff_ids.length === manifest.layers.length
    && config.rootfs.diff_ids.every((digest) => digestPattern.test(digest)), "Rootfs OCI inválido");
  for (const layer of manifest.layers) {
    entries.delete(await verifyDescriptor(layer, layerType, maxBytes));
  }

  // Docker's single-platform export also carries a compatibility manifest.
  for (const name of ["blobs/", "blobs/sha256/", "manifest.json", "repositories"]) entries.delete(name);
  requireValid(entries.size === 0, "Entradas fuera del layout OCI esperado");
  console.log(JSON.stringify({
    bytes: size, manifestDigest: descriptor.digest, configDigest: manifest.config.digest,
    layers: manifest.layers.length, platform: "linux/arm64",
  }, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
