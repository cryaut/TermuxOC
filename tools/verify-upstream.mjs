import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, openSync } from "node:fs";
import { mkdir, open, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const candidate = JSON.parse(await readFile(
  new URL("../manifests/upstream-v2.4.2.json", import.meta.url), "utf8",
));
const release = `https://github.com/${candidate.repository}/releases/download/${candidate.tag}`;
const redirectHosts = new Set(["release-assets.githubusercontent.com", "objects.githubusercontent.com"]);

async function download(name, destination, limit) {
  let url = new URL(`${release}/${name}`);
  const signal = AbortSignal.timeout(180_000);
  for (let hops = 0; hops <= 2; hops += 1) {
    const response = await fetch(url, { redirect: "manual", signal });
    if (response.status === 200) {
      let bytes = 0;
      const quota = new Transform({
        transform(chunk, _, done) {
          bytes += chunk.length;
          if (bytes > limit) done(new Error(`Límite de bytes superado: ${name}`));
          else done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body), quota,
        createWriteStream(destination, { flags: "wx", mode: 0o600 }), { signal });
      return;
    }
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
      throw new Error(`No se pudo obtener ${name} (HTTP ${response.status})`);
    }
    url = new URL(location, url);
    if (url.protocol !== "https:" || !redirectHosts.has(url.hostname)
      || url.port || url.username || url.password) {
      throw new Error("Redirección fuera de los hosts aprobados");
    }
  }
  throw new Error("Límite de redirecciones superado");
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function verify(path, expected, maxBytes) {
  const { size } = await stat(path);
  if (size < 1 || size > maxBytes || (expected.bytes !== undefined && size !== expected.bytes)) {
    throw new Error(`Tamaño inesperado: ${expected.name}`);
  }
  if (await sha256(path) !== expected.sha256) throw new Error(`SHA-256 inesperado: ${expected.name}`);
  return size;
}

async function describeElf(path) {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(64);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (bytesRead !== header.length || header.subarray(0, 6).toString("hex") !== "7f454c460201"
      || header.readUInt16LE(18) !== 183 || ![2, 3].includes(header.readUInt16LE(16))) {
      throw new Error("El ejecutable esperado debe ser ELF64 little-endian AArch64");
    }
    const tableOffset = Number(header.readBigUInt64LE(32));
    const entrySize = header.readUInt16LE(54);
    const entries = header.readUInt16LE(56);
    if (entrySize !== 56 || entries < 1 || entries > 128 || tableOffset < 64
      || tableOffset + entries * entrySize > candidate.executable.bytes) {
      throw new Error("Tabla de segmentos ELF inesperada");
    }
    const segments = Buffer.alloc(entries * entrySize);
    if ((await file.read(segments, 0, segments.length, tableOffset)).bytesRead !== segments.length) {
      throw new Error("Tabla de segmentos ELF truncada");
    }
    for (let offset = 0; offset < segments.length; offset += entrySize) {
      if (segments.readUInt32LE(offset) !== 3) continue;
      const start = Number(segments.readBigUInt64LE(offset + 8));
      const size = Number(segments.readBigUInt64LE(offset + 32));
      if (size < 2 || size > 256 || start + size > candidate.executable.bytes) break;
      const value = Buffer.alloc(size);
      if ((await file.read(value, 0, size, start)).bytesRead !== size
        || value.toString("ascii") !== "/lib/ld-linux-aarch64.so.1\0") break;
      return { format: "ELF64", machine: "AArch64", interpreter: value.subarray(0, -1).toString("ascii") };
    }
    throw new Error("Intérprete ELF glibc ARM64 inesperado");
  } finally {
    await file.close();
  }
}

async function main() {
  const [outputPath, localPath, ...extra] = process.argv.slice(2);
  if (!outputPath || extra.length > 0) {
    throw new Error("Uso: node tools/verify-upstream.mjs DIRECTORIO_NUEVO [DIRECTORIO_CON_DESCARGAS]");
  }
  const output = resolve(outputPath);
  await mkdir(output, { mode: 0o700 });
  const source = localPath ? resolve(localPath) : output;
  const archive = join(source, candidate.asset.name);
  const checksums = join(source, candidate.checksums.name);
  if (!localPath) {
    await download(candidate.asset.name, archive, candidate.asset.bytes);
    await download(candidate.checksums.name, checksums, 65_536);
  }
  const assetBytes = await verify(archive, candidate.asset, candidate.asset.bytes);
  await verify(checksums, candidate.checksums, 65_536);
  const expectedLine = `${candidate.asset.sha256}  ${candidate.asset.name}`;
  if (!(await readFile(checksums, "utf8")).split(/\r?\n/).includes(expectedLine)) {
    throw new Error("SHA256SUMS no confirma el asset fijado");
  }

  // Only the pinned, byte-verified archive is parsed. tar streams the single
  // expected entry into our own file and never extracts to archive-supplied paths.
  const tarOptions = { encoding: "utf8", timeout: 60_000 };
  const entries = execFileSync("tar", ["-tf", archive], tarOptions).trim().split(/\r?\n/);
  if (entries.length !== 1 || entries[0] !== candidate.executable.name) {
    throw new Error("Entradas inesperadas en el archivo fijado");
  }
  const executable = join(output, candidate.executable.name);
  const fd = openSync(executable, "wx", 0o600);
  try {
    execFileSync("tar", ["-xOf", archive, "--", candidate.executable.name],
      { ...tarOptions, stdio: ["ignore", fd, "pipe"] });
  } finally {
    closeSync(fd);
  }
  await verify(executable, candidate.executable, candidate.executable.bytes);
  const elf = await describeElf(executable);
  console.log(JSON.stringify({
    checkedAtUTC: new Date().toISOString(),
    environment: { platform: process.platform, arch: process.arch, node: process.version },
    repository: candidate.repository, tag: candidate.tag, commit: candidate.commit,
    asset: { ...candidate.asset, bytes: assetBytes },
    checksums: candidate.checksums,
    executable: { ...candidate.executable, ...elf },
  }, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
