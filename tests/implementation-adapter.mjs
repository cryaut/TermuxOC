import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
let payload = "";
for await (const line of lines) payload += line;
const cases = JSON.parse(payload);
const rows = cases.map(({ family, input }) => {
  if (family !== "platform") throw new Error("Familia pendiente de integración: " + family);
  const { platform, uid, origin, kernelArch, androidAbi, userland, api, pageSize } = input;
  const processArch = input.processArch ?? kernelArch;
  const values = [platform, uid, origin, kernelArch, androidAbi, userland, processArch, api, pageSize];
  if (!values.every((value) => /^[a-z0-9_-]+$/i.test(String(value)))) throw new Error("Fixture inválida");
  return values.join("\t");
});

const result = spawnSync(process.env.TERMUXOC_TEST_BASH ?? "bash", ["tests/platform-batch.sh"], {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  encoding: "utf8",
  input: rows.map((row) => row + "\n").join(""),
  timeout: 30_000,
});
if (result.error || result.status !== 0) {
  throw new Error(result.stderr || "Falló la prueba de plataforma en Bash", { cause: result.error });
}
const results = result.stdout.trim().split(/\r?\n/);
if (results.length !== cases.length) throw new Error("El detector devolvió un lote incompleto");
console.log(JSON.stringify(cases.map(({ id }, index) => ({ id, observed: { status: results[index] } }))));
