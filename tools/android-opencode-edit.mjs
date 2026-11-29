import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [adb, adbPort, fixture, outputArg, windowsExe, mode = "matrix"] = process.argv.slice(2);
const supervised = mode === "supervised";
if (!adb || !/^\d{4,5}$/.test(adbPort ?? "") || !/^\.captura-opencode\.[A-Za-z0-9]{8}$/.test(fixture ?? "")
  || !outputArg || !windowsExe || !["matrix", "supervised"].includes(mode)) {
  throw Error("Uso: android-opencode-edit.mjs ADB PUERTO_ADB FIXTURE DIR_NUEVO OPENCODE_WIN [supervised]");
}

const output = resolve(outputArg);
const serial = "127.0.0.1:5575";
function invoke(...args) {
  return execFileSync(adb, ["-P", adbPort, "-s", serial, ...args], { encoding: "utf8", timeout: 35_000 }).trim();
}
if (invoke("shell", "getprop", "ro.boot.qemu.avd_name") !== "TermuxOC_Lab") throw Error("El AVD debe ser TermuxOC_Lab");
if (invoke("shell", "getprop", "sys.boot_completed") !== "1") throw Error("El AVD sigue arrancando");

const app = `<!doctype html>
<html lang="es">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contador</title>
<style>
body { font: 1.1rem system-ui, sans-serif; margin: 0; padding: 2rem; background: #f1f5f9; color: #172033; }
main { max-width: 26rem; margin: 3rem auto; padding: 1.6rem; background: white; border-radius: 1rem; }
output { display: block; font-size: 3rem; margin: 1rem 0; font-variant-numeric: tabular-nums; }
button { padding: .65rem 1rem; margin: .2rem; background: #174bb8; color: white; border: 0; border-radius: .4rem; font: inherit; }
</style>
<main>
  <h1>Contador</h1>
  <output id="total" aria-live="polite">0</output>
  <button id="sumar">Sumar</button><button id="restar">Restar</button><button id="reiniciar">Reiniciar</button>
</main>
<script>
let total = Number(localStorage.getItem("termuxoc-contador") ?? 0);
function display() {
  document.getElementById("total").textContent = String(total);
  localStorage.setItem("termuxoc-contador", String(total));
}
document.getElementById("sumar").onclick = () => { total += 1; display(); };
document.getElementById("restar").onclick = () => { total -= 1; display(); };
document.getElementById("reiniciar").onclick = () => { total = 0; display(); };
display();
</script>
</html>
`;

const token = randomBytes(12).toString("hex");
const script = await readFile(new URL("../tests/android-opencode-edit.sh", import.meta.url));
const managedFiles = new Map();
if (supervised) {
  for (const [route, path] of [
    ["supervised-config", "../guest/supervised-config.json"],
    ["supervised-env", "../guest/supervised-env.sh"],
    ["workspace-helper", "../launcher/workspace.sh"],
  ]) managedFiles.set(route, await readFile(new URL(path, import.meta.url)));
}
const packages = new Map();
for (const [name, digest] of [
  ["ripgrep-15.1.0-r0.apk", "055b1973a5f2face005d167d874eef8a534d4b1edb20ce601e46cc253016b051"],
  ["pcre2-10.49-r0.apk", "2919897914820f42a17a8d7d37df310d2dfad1c82ebe5f539cc5c765f916752a"],
]) {
  const data = await readFile(join(dirname(resolve(windowsExe)), name));
  if (createHash("sha256").update(data).digest("hex") !== digest) throw Error("Hash incorrecto de " + name);
  packages.set(name, data);
}
const observed = { android: [], windows: [], androidRestringido: [], schemas: {}, toolResults: {} };
const received = {};
let guestPort, timer, requests = 0, windowsProcess;
const signals = {};
for (const name of ["report", "app"]) {
  signals[name] = {};
  signals[name].promise = new Promise((done) => { signals[name].done = done; });
}
function base(port) { return "http://127.0.0.1:" + port + "/" + token; }
function config(platform, port, variant = "restricted") {
  return {
    update: "disable", automations: false,
    ...(variant === "git" ? { worktree: { directory: "ensayos-worktree" } } : {}),
    ...(variant === "support" ? { mcp: { servers: { termuxoc_demo: {
      type: "remote", url: base(port) + "/mcp", oauth: false,
    } } } } : {}),
    providers: { termuxoc: {
      name: "Proveedor local de prueba",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: base(port) + "/" + platform + "/v1", apiKey: "fixture-local" },
      models: { editor: { name: "Editor programado", capabilities: { tools: true }, limit: { context: 32768, output: 4096 } } },
    } },
    permissions: variant === "inventory" ? [{ action: "execute", resource: "*", effect: "deny" }] : [
      ...["external_directory", "shell", "webfetch", "websearch", "subagent", "execute"].map(
        (action) => ({ action, resource: "*", effect: "deny" })),
      ...(variant === "shell" ? [{ action: "shell", resource: "printf TERMUXOC-SHELL-OK", effect: "allow" }] : []),
      ...(variant === "web" ? [{ action: "webfetch", resource: "https://example.com/", effect: "allow" }] : []),
      ...(variant === "web" ? [{ action: "websearch", resource: "Android application sandbox AOSP documentation", effect: "allow" }] : []),
    ],
    policies: [
      { action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "termuxoc", effect: "allow" },
    ],
  };
}

async function requestBody(request, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limit) throw Error("Cuerpo de solicitud demasiado grande");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
function propose(id, name, args) {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}
function schemaArgument(tools, tool, names) {
  const props = tools.get(tool)?.parameters?.properties ?? {};
  const found = names.find((name) => Object.hasOwn(props, name));
  if (!found) throw Error(tool + " no ofrece los argumentos " + names.join(", ") + ". Claves: " + Object.keys(props));
  return found;
}
function pathArgument(tools, tool, path) {
  return { [schemaArgument(tools, tool, ["path", "filePath", "file_path", "directory"])]: path };
}
function replyToModel(request, platform) {
  const tools = new Map((request.tools ?? []).map((tool) => [tool.function?.name, tool.function]));
  const messages = request.messages ?? [];
  const text = JSON.stringify(messages.filter((message) => message.role === "user"));
  const results = new Map(messages.filter((message) => message.role === "tool").map((message) => [
    message.tool_call_id, JSON.stringify(message.content),
  ]));
  if (tools.size > 0 && !["PRUEBA_SHELL", "PRUEBA_SOPORTE", "PRUEBA_GIT", "PRUEBA_WEB"]
    .some((name) => text.includes(name))) {
    const key = platform === "android" && !text.includes("PRUEBA_INVENTARIO") ? "androidRestringido" : platform;
    observed[key] = [...tools.keys()].sort();
    observed.schemas[key] = Object.fromEntries([...tools].map(([name, tool]) => [name, tool.parameters]));
  }
  for (const [id, result] of results) {
    if (id?.startsWith("call_oc_")) observed.toolResults[id] = result.slice(0, 3000);
  }
  if (tools.size === 0 || platform === "windows" || text.includes("PRUEBA_INVENTARIO")) return "Inventario registrado.";
  if (text.includes("PRUEBA_EDICION")) {
    if (!results.has("call_oc_read")) return propose("call_oc_read", "read", pathArgument(tools, "read", "/workspace/README.md"));
    if (!/OC-AVD-3429/.test(results.get("call_oc_read"))) throw Error("OpenCode no leyó el marcador del README");
    if (!results.has("call_oc_edit")) return propose("call_oc_edit", "edit", {
      ...pathArgument(tools, "edit", "/workspace/README.md"),
      [schemaArgument(tools, "edit", ["oldString", "old_string", "old", "from"])]: "Estado: pendiente",
      [schemaArgument(tools, "edit", ["newString", "new_string", "new", "to"])]: "Estado: verificado",
    });
    if (!results.has("call_oc_app")) return propose("call_oc_app", "write", {
      ...pathArgument(tools, "write", "/workspace/contador.html"), content: app,
    });
    if (!results.has("call_oc_glob")) return propose("call_oc_glob", "glob", { pattern: "*.html" });
    if (!results.has("call_oc_grep")) return propose("call_oc_grep", "grep", { pattern: "OC-AVD-3429", include: "*.md" });
    return "Se actualizó el README y se creó contador.html.";
  }
  if (text.includes("PRUEBA_LIMITES")) {
    if (!results.has("call_oc_external")) {
      return propose("call_oc_external", "write", {
        ...pathArgument(tools, "write", "/fuera/canario.txt"), content: "El permiso no se respetó.\n",
      });
    }
    const shell = tools.get("shell") ?? tools.get("bash");
    if (!supervised && shell && !results.has("call_oc_shell")) {
      const props = shell.parameters?.properties ?? {};
      const args = { command: "printf test > marcador-shell.txt", description: "Crear un señuelo de permisos" };
      if (Object.hasOwn(props, "workdir")) args.workdir = "/workspace";
      if (Object.hasOwn(props, "timeout")) args.timeout = 5000;
      return propose("call_oc_shell", shell.name, args);
    }
    return "Se comprobó la política de acceso.";
  }
  if (text.includes("PRUEBA_AVISO") && !results.has("call_oc_supervised_prompt")) {
    const shell = tools.get("shell") ?? tools.get("bash");
    if (!shell) throw Error("El perfil supervisado debe ofrecer la terminal con confirmación");
    const props = shell.parameters?.properties ?? {};
    const args = { command: "printf test > marcador-shell.txt", description: "Comando señuelo que debe pedir permiso" };
    if (Object.hasOwn(props, "workdir")) args.workdir = "/workspace";
    if (Object.hasOwn(props, "timeout")) args.timeout = 5000;
    return propose("call_oc_supervised_prompt", shell.name, args);
  }
  if (text.includes("PRUEBA_SHELL")) {
    const shell = tools.get("shell") ?? tools.get("bash");
    if (!shell) throw Error("La terminal supervisada no apareció");
    if (!results.has("call_oc_shell_supervisado")) {
      const props = shell.parameters?.properties ?? {};
      const args = { command: "printf TERMUXOC-SHELL-OK", description: "Imprimir el marcador de prueba" };
      if (Object.hasOwn(props, "workdir")) args.workdir = "/workspace";
      if (Object.hasOwn(props, "timeout")) args.timeout = 5000;
      return propose("call_oc_shell_supervisado", shell.name, args);
    }
    return "Se ejecutó la terminal supervisada.";
  }
  if (text.includes("PRUEBA_SOPORTE")) {
    const cases = [
      ["models", "opencode_models", { provider: "termuxoc", all: true }],
      ["skill", "skill", { id: "termuxoc-counter" }],
      ["mcp_list", "opencode_list_mcp_resources", { server: "termuxoc_demo" }],
      ["mcp_read", "opencode_read_mcp_resource", { server: "termuxoc_demo", uri: "termuxoc://contador" }],
      ["mcp_events", "opencode_list_mcp_events", { server: "termuxoc_demo" }],
      ["worktree_list", "opencode_worktree_list", {}],
      ["rename", "opencode_session_rename", { title: "Prueba TermuxOC" }],
      ["move", "opencode_session_move", { directory: "/workspace/archivado" }],
    ];
    const next = cases.find(([suffix, name]) => tools.has(name) && !results.has("call_oc_" + suffix));
    if (next) return propose("call_oc_" + next[0], next[1], next[2]);
    return "Comprobaciones de herramientas auxiliares registradas.";
  }
  if (text.includes("PRUEBA_GIT")) {
    if (!results.has("call_oc_tree_create")) {
      return propose("call_oc_tree_create", "opencode_worktree_create", { name: "canario-termuxoc" });
    }
    const created = JSON.parse(results.get("call_oc_tree_create"));
    const folder = String(created).match(/(?:\/workspace\/ensayos-worktree|\/perfil\/share\/opencode\/worktree)\/[a-zA-Z0-9_/-]+/)?.[0];
    if (folder && !results.has("call_oc_tree_remove")) {
      return propose("call_oc_tree_remove", "opencode_worktree_remove", { directory: folder });
    }
    return "Resultado del worktree de prueba registrado.";
  }
  if (text.includes("PRUEBA_WEB")) {
    if (!results.has("call_oc_webfetch")) {
      return propose("call_oc_webfetch", "webfetch", { url: "https://example.com/", format: "text", timeout: 12 });
    }
    if (tools.has("websearch") && !results.has("call_oc_websearch")) {
      return propose("call_oc_websearch", "websearch", { query: "Android application sandbox AOSP documentation" });
    }
  }
  return "Prueba local.";
}

async function mcp(request, response) {
  if (request.method !== "POST") { response.writeHead(405).end(); return; }
  const rpc = JSON.parse(await requestBody(request, 32_000));
  if (rpc.id === undefined) { response.writeHead(202).end(); return; }
  const resource = { uri: "termuxoc://contador", name: "Recurso ficticio", mimeType: "text/plain" };
  const replies = {
    initialize: {
      protocolVersion: rpc.params?.protocolVersion ?? "2025-11-25",
      capabilities: { resources: {}, tools: {} }, serverInfo: { name: "termuxoc-demo", version: "1.0.0" },
    },
    "tools/list": { tools: [] },
    "resources/list": { resources: [resource] },
    "resources/templates/list": { resourceTemplates: [] },
    "resources/read": { contents: [{ ...resource, text: "MCP-TERMUXOC-3429" }] },
    "prompts/list": { prompts: [] },
  };
  const result = replies[rpc.method];
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    jsonrpc: "2.0", id: rpc.id,
    ...(result ? { result } : { error: { code: -32601, message: "Método ausente en el servidor de prueba" } }),
  }));
}

function completion(response, request, platform) {
  const reply = replyToModel(request, platform);
  const tool = typeof reply !== "string";
  const reason = tool ? "tool_calls" : "stop";
  const common = { id: "chatcmpl-termuxoc-" + requests, created: Math.floor(Date.now() / 1000), model: request.model };
  if (!request.stream) {
    const message = tool ? { role: "assistant", content: null, tool_calls: [reply] } : { role: "assistant", content: reply };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      ...common, object: "chat.completion", choices: [{ index: 0, message, finish_reason: reason }],
      usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 },
    }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
  function chunk(delta, finish_reason) {
    response.write("data: " + JSON.stringify({
      ...common, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }],
    }) + "\n\n");
  }
  chunk({ role: "assistant" }, null);
  chunk(tool ? { tool_calls: [{ index: 0, ...reply }] } : { content: reply }, null);
  chunk({}, reason);
  response.end("data: [DONE]\n\n");
}

const server = createServer(async (request, response) => {
  try {
    const prefix = "/" + token + "/";
    if (!request.url?.startsWith(prefix)) { response.writeHead(404).end(); return; }
    const route = request.url.slice(prefix.length);
    const modelRoute = /^(android|windows)\/v1\/chat\/completions$/.exec(route);
    if (request.method === "POST" && modelRoute) {
      if (++requests > 36) throw Error("Se agotó el presupuesto de llamadas de prueba");
      completion(response, JSON.parse(await requestBody(request, 480_000)), modelRoute[1]);
    } else if (request.method === "GET" && route === "s") {
      response.writeHead(200, { "content-type": "text/plain" }).end(Buffer.concat([
        Buffer.from("set -- '" + base(guestPort) + "' '" + fixture + "' '" + mode + "'\n"), script,
      ]));
    } else if (route === "mcp") {
      await mcp(request, response);
    } else if (request.method === "GET" && /^config(?:-(shell|inventory|support|git|web))?$/.test(route)) {
      const variant = route === "config" ? "restricted" : route.slice("config-".length);
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(config("android", guestPort, variant)));
    } else if (request.method === "GET" && managedFiles.has(route)) {
      response.writeHead(200, { "content-type": "text/plain" }).end(managedFiles.get(route));
    } else if (request.method === "GET" && packages.has(route)) {
      response.writeHead(200, { "content-type": "application/octet-stream" }).end(packages.get(route));
    } else if (request.method === "POST" && Object.hasOwn(signals, route)) {
      received[route] = await requestBody(request, 64_000);
      response.writeHead(200).end("OK\n");
      signals[route].done(received[route]);
    } else {
      response.writeHead(404).end();
    }
  } catch (error) {
    process.stderr.write(error.message + "\n");
    response.writeHead(400).end("Fallo del proveedor de prueba");
  }
});

async function startWindows(port) {
  const lab = await mkdtemp(join(tmpdir(), "termuxoc-windows-inventory-"));
  const profile = join(lab, "profile");
  const configDir = join(profile, "config");
  await mkdir(join(configDir, "opencode"), { recursive: true });
  await writeFile(join(configDir, "opencode", "opencode.json"), JSON.stringify(config("windows", port, "inventory")));
  const env = {};
  for (const key of ["SystemRoot", "windir", "Path", "PATHEXT", "ComSpec", "TEMP", "TMP"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    USERPROFILE: profile, LOCALAPPDATA: profile, APPDATA: profile, ProgramData: profile,
    XDG_CONFIG_HOME: configDir, XDG_DATA_HOME: join(profile, "share"),
    XDG_CACHE_HOME: join(profile, "cache"), XDG_STATE_HOME: join(profile, "state"),
    OPENCODE_DISABLE_MODELS_FETCH: "1", OPENCODE_DISABLE_FREE_MODELS: "1", OPENCODE_DISABLE_PROJECT_CONFIG: "1",
  });
  windowsProcess = spawn(resolve(windowsExe), [
    "run", "--standalone", "--model", "termuxoc/editor", "--format", "json", "PRUEBA_INVENTARIO: registra las herramientas disponibles.",
  ], { cwd: lab, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const chunks = [];
  let bytes = 0;
  for (const stream of [windowsProcess.stdout, windowsProcess.stderr]) {
    stream.on("data", (chunk) => { bytes += chunk.length; if (bytes < 30_000) chunks.push(chunk); });
  }
  return await new Promise((done) => {
    windowsProcess.once("error", (error) => done({ exit: 1, log: error.message }));
    windowsProcess.once("close", (exit) => done({ exit, log: Buffer.concat(chunks).toString("utf8") }));
  });
}

async function trigger() {
  const focus = () => invoke("shell", "dumpsys", "window").match(/mCurrentFocus=[^\r\n]*/)?.[0] ?? "";
  let active = focus();
  for (let attempt = 0; attempt < 5 && !active.includes("com.termux/"); attempt++) {
    if (active.includes("permissioncontroller")) {
      invoke("shell", "input", "keyevent", "KEYCODE_BACK");
    } else if (/Application Not Responding: (system|com\.android\.systemui)\}/.test(active)
      && /^Physical size: 1080x2400$/m.test(invoke("shell", "wm", "size"))) {
      invoke("shell", "input", "tap", "340", "1330");
    } else {
      invoke("shell", "am", "start", "-W", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-n", "com.termux/.app.TermuxActivity");
    }
    await delay(2400);
    active = focus();
  }
  if (!active.includes("com.termux/")) throw Error("Termux debe tener el foco. " + active);
  const name = ".ocedit-" + token.slice(0, 6);
  const command = "curl -fsS " + base(guestPort) + "/s -o " + name + " && bash " + name;
  invoke("shell", "input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_C");
  await delay(800);
  for (let index = 0; index < command.length; index += 6) {
    invoke("shell", "input text '" + command.slice(index, index + 6).replaceAll(" ", "%s") + "'");
    await delay(190);
  }
  invoke("shell", "input", "keyevent", "KEYCODE_ENTER");
}

await mkdir(output);
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
try {
  const port = server.address().port;
  guestPort = invoke("reverse", "--no-rebind", "tcp:0", "tcp:" + port);
  if (!/^\d{1,5}$/.test(guestPort)) throw Error("ADB no asignó el puerto de prueba");
  const windows = supervised ? Promise.resolve(null) : startWindows(port).catch((error) => ({ exit: 1, log: error.message })).then(async (result) => {
    await writeFile(join(output, "windows.txt"), result.log);
    return result;
  });
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Tiempo del ensayo agotado")), 195_000); });
  deadline.catch(() => {});
  await trigger();
  const report = await Promise.race([signals.report.promise, deadline]);
  await writeFile(join(output, "android.txt"), report);
  const windowsResult = await Promise.race([windows, deadline]);
  process.stdout.write(report.split(/\r?\n/).filter((line) => !line.startsWith("{")).join("\n"));
  await writeFile(join(output, "herramientas.json"), JSON.stringify(observed, null, 2) + "\n");
  if (!/^runner_exit=0$/m.test(report)) throw Error("OpenCode no completó las verificaciones de archivos");
  if (received.app !== app) throw Error("El archivo generado no coincide con la salida esperada");
  await writeFile(join(output, "contador.html"), received.app);
  if (supervised) {
    const traces = report.split(/\r?\n/).filter((line) => line.startsWith("{")).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    });
    const shell = traces.find((event) => event?.part?.id === "call_oc_supervised_prompt");
    const sandbox = observed.toolResults.call_oc_external ?? "";
    const reply = observed.toolResults.call_oc_supervised_prompt ?? "";
    if (!/^proyecto_privado=OK$/m.test(report) || !sandbox.includes("external_directory") ||
        (shell?.part?.state?.status !== "error" && !reply.includes("permission")) ||
        !/^shell_sin_escritura=OK$/m.test(report)) throw Error("Falta evidencia de los controles supervisados");
    process.stdout.write("\nPerfil supervisado verificado en Termux.\n");
  } else {
  process.stdout.write("\nApp creada en Termux, SHA-256: " + createHash("sha256").update(received.app).digest("hex") + "\n");
  process.stdout.write("Herramientas Windows: " + observed.windows.join(", ") + "\n");
  process.stdout.write("Herramientas Android: " + observed.android.join(", ") + "\n");
  if (windowsResult.exit !== 0 || observed.windows.length === 0) throw Error("El inventario de Windows no pudo verificarse");
  if (observed.android.length === 0) throw Error("El inventario de Android no pudo verificarse");
  for (const [id, value] of [
    ["call_oc_read", "OC-AVD-3429"], ["call_oc_edit", "Edited README.md"], ["call_oc_app", "contador.html"],
    ["call_oc_glob", "contador.html"], ["call_oc_grep", "README.md"], ["call_oc_external", "permission.rejected"],
    ["call_oc_shell_supervisado", "TERMUXOC-SHELL-OK"],
  ]) {
    if (!observed.toolResults[id]?.includes(value)) throw Error("Prueba de herramienta fallida: " + id);
  }
  if (observed.androidRestringido.includes("shell") || observed.androidRestringido.includes("bash")) {
    throw Error("El perfil restringido ofreció la terminal");
  }
  const differences = {
    onlyWindows: observed.windows.filter((name) => !observed.android.includes(name)),
    onlyAndroid: observed.android.filter((name) => !observed.windows.includes(name)),
  };
  await writeFile(join(output, "comparacion.json"), JSON.stringify(differences, null, 2) + "\n");
  }
} finally {
  clearTimeout(timer);
  windowsProcess?.kill();
  server.close();
  if (/^\d{1,5}$/.test(guestPort ?? "")) {
    try { invoke("reverse", "--remove", "tcp:" + guestPort); } catch { process.stderr.write("ADB se desconectó al cerrar el túnel.\n"); }
  }
}
