import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { evaluate } from "./model.mjs";
import { vectors, VERSION } from "./vectors.mjs";

function readOptions(args) {
  const options = { json: false };
  while (args.length > 0) {
    const option = args.shift();
    if (option === "--json") {
      options.json = true;
    } else if (["--adapter", "--case", "--family"].includes(option) && args.length && !args[0].startsWith("--")) {
      options[option.slice(2)] = args.shift();
    } else {
      throw new Error("Uso: node tests/run.mjs [--json] [--adapter RUTA.mjs] [--case ID | --family FAMILIA]");
    }
  }
  if (options.case && options.family) throw new Error("Selecciona un caso o una familia.");
  return options;
}

function callAdapter(adapter, cases) {
  const payload = cases.map(({ id, family, input }) => ({ id, family, input }));
  const reply = spawnSync(process.execPath, [adapter], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000,
    shell: false,
  });
  if (reply.error || reply.status !== 0) {
    throw new Error("El adaptador no completó el lote", { cause: reply.error });
  }
  const values = JSON.parse(reply.stdout);
  if (!Array.isArray(values) || values.length !== cases.length) {
    throw new Error("El adaptador debe devolver exactamente una observación por caso.");
  }
  const indexed = new Map(values.map(({ id, observed }) => [id, observed]));
  if (indexed.size !== cases.length || cases.some(({ id }) => !indexed.has(id))) {
    throw new Error("El adaptador devolvió IDs duplicados, sobrantes o faltantes.");
  }
  return indexed;
}

const controls = [
  ["platform", "aceptar ABI no compatible", "ERR_ABI", () => ({ status: "OK" })],
  ["workspace", "aceptar enlace", "ERR_LINK", () => ({ status: "OK" })],
  ["workspace", "aceptar sustitución de ruta", "ERR_CHANGED", () => ({ status: "OK" })],
  ["manifest", "aceptar firma inválida", "ERR_SIGNATURE", () => ({ status: "OK" })],
  ["manifest", "aceptar otro origen", "ERR_ORIGIN", () => ({ status: "OK" })],
  ["archive", "aceptar tipo no regular", "ERR_KIND", () => ({ status: "OK" })],
  ["archive", "ignorar cuota", "ERR_QUOTA", () => ({ status: "OK" })],
  ["transaction", "activar después de fallo de salud", "ERR_SMOKE",
    (actual) => ({ ...actual, active: "candidate" })],
  ["transaction", "perder slot previo tras corte", "COMMITTED_RECOVER",
    (actual) => ({ ...actual, previous: null }), (test) => test.expected.previous !== null],
];

function checkControls(allCases) {
  return controls.map(([family, mutation, status, mutate, suitable = () => true]) => {
    const test = allCases.find((item) => item.family === family && item.expected.status === status
      && suitable(item));
    if (!test) throw new Error("Control sin fixture: " + mutation);
    const actual = evaluate(test.family, test.input);
    return {
      id: test.id,
      mutation,
      detected: isDeepStrictEqual(actual, test.expected)
        && !isDeepStrictEqual(mutate(actual), test.expected),
    };
  });
}

function main() {
  const startedAtUTC = new Date().toISOString();
  const start = performance.now();
  const options = readOptions(process.argv.slice(2));
  const allCases = [...vectors()];
  const cases = allCases.filter(({ id, family }) =>
    (!options.case || id === options.case) && (!options.family || family === options.family));
  if (cases.length === 0) throw new Error("Selección desconocida: " + (options.case ?? options.family));
  const unique = new Set(cases.map(({ family, input }) => JSON.stringify([family, input])));
  if (unique.size !== cases.length) throw new Error("Se encontraron entradas repetidas.");
  const results = options.adapter ? callAdapter(options.adapter, cases) : null;
  const failures = [];
  const byFamily = {};
  for (const test of cases) {
    const actual = results ? results.get(test.id) : evaluate(test.family, test.input);
    byFamily[test.family] ??= { checked: 0, passed: 0, failed: 0 };
    const tally = byFamily[test.family];
    tally.checked += 1;
    if (isDeepStrictEqual(actual, test.expected)) {
      tally.passed += 1;
    } else {
      tally.failed += 1;
      failures.push({ ...test, actual });
    }
  }
  const mutationControls = options.case || options.family || options.adapter ? [] : checkControls(allCases);
  const report = {
    mode: options.adapter ? "ADAPTER" : "MODELO",
    vectorVersion: VERSION,
    vectorSHA256: createHash("sha256").update(JSON.stringify(cases)).digest("hex"),
    startedAtUTC,
    environment: { platform: process.platform, arch: process.arch, node: process.version },
    elapsedMs: Math.round(performance.now() - start),
    checked: cases.length,
    passed: cases.length - failures.length,
    failed: failures.length,
    byFamily,
    mutationControls,
    failures,
  };
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(report.mode + " · " + report.passed + "/" + report.checked + " casos aprobados");
    console.table(byFamily);
    if (mutationControls.length) {
      console.log(mutationControls.filter(({ detected }) => detected).length
        + "/" + mutationControls.length + " controles de mutación detectados");
    }
    if (failures.length) console.error(JSON.stringify(failures.slice(0, 5), null, 2));
  }
  if (failures.length || mutationControls.some(({ detected }) => !detected)) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
