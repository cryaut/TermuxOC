import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const [adb, serial, output, mode = "checks", ...extra] = process.argv.slice(2);
if (!adb || !/^emulator-\d+$/u.test(serial ?? "") || !output
  || !["checks", "deps-plan", "node-plan", "lifecycle"].includes(mode) || extra.length) {
  throw new Error("Uso: node tools/android-lab.mjs ADB SERIAL_EMULADOR ARCHIVO_NUEVO [deps-plan | node-plan | lifecycle]");
}
function invoke(...args) {
  return execFileSync(adb, ["-s", serial, ...args], { encoding: "utf8", timeout: 25_000 }).trim();
}
if (invoke("emu", "avd", "name").split(/\r?\n/)[0].trim() !== "TermuxOC_Lab") {
  throw new Error("El AVD seleccionado debe ser la copia desechable TermuxOC_Lab");
}
if (invoke("shell", "getprop", "sys.boot_completed") !== "1"
  || !invoke("shell", "pm", "path", "com.termux").startsWith("package:")) {
  throw new Error("El AVD debe haber arrancado y tener Termux instalado");
}

const files = new Map();
for (const path of [
  "install.sh", "install/platform.sh", "install/registry.sh", "install/dependencies.sh", "launcher/oc-termux", "launcher/workspace.sh",
  "tests/android-lab.sh", "tests/registry.sh",
]) {
  files.set(path, await readFile(new URL(`../${path}`, import.meta.url)));
}
if (mode === "lifecycle") {
  for (const path of [
    "install/lifecycle.mjs", "install/lifecycle-cli.mjs", "install/manifest.mjs", "install/slot-verify.sh",
    "install/https-source.mjs", "install/proot-backend.mjs", "tests/lab-fixtures.mjs", "tests/lifecycle.test.mjs",
    "tests/manifest.test.mjs", "tests/https-source.test.mjs", "tests/proot-backend.test.mjs", "tests/supervised.test.mjs",
    "tools/verify-guest.mjs", "tools/build-guest.sh", "guest/Dockerfile", "guest/lab-entrypoint.sh",
    "guest/supervised-env.sh", "guest/supervised-config.json",
  ]) {
    files.set(path, await readFile(new URL(`../${path}`, import.meta.url)));
  }
}
const token = randomBytes(12).toString("hex");
let acceptReport;
let servedEntry = false;
let devicePort;
const report = new Promise((resolve) => { acceptReport = resolve; });
const server = createServer(async (request, response) => {
  const route = request.url?.split("/").slice(1);
  const name = route?.slice(1).join("/");
  if (route?.[0] !== token) { response.writeHead(404).end(); return; }
  if (request.method === "GET" && name === "start") {
    const entry = `set -- 'http://127.0.0.1:${devicePort}/${token}' '${mode}'\n`;
    response.writeHead(200, { "content-type": "text/plain" }).end(
      Buffer.concat([Buffer.from(entry), files.get("tests/android-lab.sh")]));
    servedEntry = true;
    return;
  }
  if (request.method === "GET" && files.has(name)) {
    response.writeHead(200, { "content-type": "text/plain" }).end(files.get(name));
    return;
  }
  if (request.method === "POST" && name === "report") {
    const body = [];
    let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > 16_384) { response.writeHead(413).end(); return; }
      body.push(chunk);
    }
    response.writeHead(200).end("OK\n");
    acceptReport(Buffer.concat(body).toString("utf8"));
    return;
  }
  response.writeHead(404).end();
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const port = server.address().port;
let timer;
async function typeCommand(command) {
  const focus = invoke('shell', 'dumpsys', 'window');
  if (!/mCurrentFocus=[^\r\n]*\bcom\.termux\//.test(focus)) {
    throw new Error('La ventana activa del AVD no es Termux');
  }
  invoke("shell", "input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_C");
  await delay(900);
  for (let offset = 0; offset < command.length; offset += 6) {
    const chunk = command.slice(offset, offset + 6).replaceAll(" ", "%s");
    invoke("shell", `input text '${chunk}'`);
    await delay(220);
  }
  invoke("shell", "input", "keyevent", "KEYCODE_ENTER");
}

try {
  devicePort = invoke("reverse", "--no-rebind", "tcp:0", `tcp:${port}`);
  if (!/^\d{1,5}$/.test(devicePort) || Number(devicePort) < 1 || Number(devicePort) > 65_535) {
    devicePort = undefined;
    throw new Error("ADB no devolvió un puerto de loopback válido");
  }
  invoke("shell", "am", "start", "-W", "-n", "com.termux/.app.TermuxActivity");
  const base = `http://127.0.0.1:${devicePort}/${token}`;
  const filename = `.oclab-${token.slice(0, 8)}`;
  for (let attempts = 0; attempts < 2 && !servedEntry; attempts += 1) {
    await typeCommand(`curl -fsS ${base}/start -o ${filename}`);
    for (let i = 0; i < 10 && !servedEntry; i += 1) await delay(500);
  }
  if (!servedEntry) throw new Error("Termux no recibió el script del ensayo por loopback");
  await delay(1000);
  await typeCommand(`bash ${filename}`);
  const result = await Promise.race([
    report,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Termux no devolvió el reporte del ensayo")),
        mode === "lifecycle" ? 230_000 : mode === "checks" ? 70_000 : 150_000);
    }),
  ]);
  await writeFile(output, result, { flag: "wx" });
  process.stdout.write(result);
  if (mode === "lifecycle" && !/^lab_lifecycle=PASS$/m.test(result)) process.exitCode = 1;
} finally {
  clearTimeout(timer);
  server.close();
  if (devicePort) {
    try { invoke("reverse", "--remove", `tcp:${devicePort}`); } catch {
      process.stderr.write("No se pudo cerrar el puerto del AVD por ADB.\n");
    }
  }
}
