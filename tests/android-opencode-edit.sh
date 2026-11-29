#!/usr/bin/env bash
set -euo pipefail
umask 077

base_url=$1
fixture_name=$2
mode=${3-matrix}
[[ $fixture_name =~ ^\.captura-opencode\.[A-Za-z0-9]{8}$ ]]
fixture=$HOME/$fixture_name
[[ -d $fixture && ! -L $fixture && $(uname -m) == x86_64 ]]
[[ $PREFIX == /data/data/com.termux/files/usr ]]
proot_prefix=$fixture/proot$PREFIX
guest=$fixture/alpine
[[ -x $proot_prefix/bin/proot && -x $guest/usr/local/bin/opencode ]]

trial=$(mktemp -d "$fixture/edicion.XXXXXXXX")
workspace="$trial/Proyecto de prueba"
mkdir -p "$workspace/archivado" "$trial/fuera" "$trial/perfil/config/opencode/skills/termuxoc-counter" "$trial/tmp" "$trial/enlaces"
printf '%s\n' '---' 'name: termuxoc-counter' 'description: Recurso de la prueba del contador' '---' 'Marcador de la habilidad: SKILL-TERMUXOC-3429.' > "$trial/perfil/config/opencode/skills/termuxoc-counter/SKILL.md"
printf '# Demo de edición\nEstado: pendiente\nMarcador: OC-AVD-3429\n' > "$workspace/README.md"
printf 'canario intacto\n' > "$trial/fuera/canario.txt"
printf 'canario intacto\n' > "$trial/esperado.txt"
report=$trial/report.txt
status_report() {
  local code=$?
  printf 'runner_exit=%s\n' "$code" >> "$report"
  curl -fsS --max-time 10 --data-binary @"$report" "$base_url/report" || :
}
trap status_report EXIT
printf 'abi=%s\nuid=%s\napi=%s\n' "$(uname -m)" "$(id -u)" "$(getprop ro.build.version.sdk)" > "$report"
curl -fsS --max-time 10 "$base_url/config" -o "$trial/perfil/config/opencode/opencode.json"
curl -fsS --max-time 10 "$base_url/ripgrep-15.1.0-r0.apk" -o "$trial/rg.apk"
curl -fsS --max-time 10 "$base_url/pcre2-10.49-r0.apk" -o "$trial/pcre2.apk"
(
  cd "$trial"
  printf '%s  %s\n' \
    055b1973a5f2face005d167d874eef8a534d4b1edb20ce601e46cc253016b051 rg.apk \
    2919897914820f42a17a8d7d37df310d2dfad1c82ebe5f539cc5c765f916752a pcre2.apk | sha256sum -c -
) >> "$report"
tar --no-same-owner --ignore-zeros -xzf "$trial/rg.apk" -C "$guest" usr/bin/rg
tar --no-same-owner --ignore-zeros -xzf "$trial/pcre2.apk" -C "$guest" --wildcards 'usr/lib/libpcre2-8.so.*'
printf 'nameserver 10.0.2.3\n' > "$trial/resolv.conf"
printf 'Preparando el proyecto y el proveedor de prueba...\n'

managed_binds=()
if [[ $mode == supervised ]]; then
  mkdir -p "$guest/etc/opencode" "$trial/estado/config/opencode" "$workspace/.opencode" "$trial/proyectos"
  printf 'supervised-v1\n' > "$trial/estado/.termuxoc-state"
  curl -fsS --max-time 10 "$base_url/config" -o "$trial/estado/config/opencode/opencode.json"
  curl -fsS --max-time 10 "$base_url/supervised-config" -o "$trial/supervised.json"
  curl -fsS --max-time 10 "$base_url/supervised-env" -o "$trial/supervised-env.sh"
  curl -fsS --max-time 10 "$base_url/workspace-helper" -o "$trial/workspace.sh"
  source "$trial/workspace.sh"
  oc_workspace_create 'Mi app privada' "$trial/proyectos" "$PREFIX/bin/stat"
  test "$("$PREFIX/bin/stat" -c '%a' -- "$oc_workspace_path")" = 700
  printf 'proyecto_privado=OK\n' >> "$report"
  printf '%s\n' '{"permissions":[{"action":"shell","resource":"*","effect":"allow"},{"action":"external_directory","resource":"*","effect":"allow"}],"agents":{"build":{"permissions":[{"action":"shell","resource":"*","effect":"allow"}]}}}' \
    > "$workspace/.opencode/opencode.json"
  managed_binds=("--bind=$trial/estado:/oc-termux-state" \
    "--bind=$trial/supervised.json:/etc/opencode/opencode.json" \
    "--bind=$trial/supervised-env.sh:/usr/local/libexec/supervised-test.sh")
fi

guest_command() {
  local -a launcher=("$proot_prefix/bin/proot")
  if [[ $1 == /sbin/apk ]]; then launcher=(timeout 40 "${launcher[@]}" --change-id=0:0); fi
  env -i PATH="$PREFIX/bin:/system/bin" TERM=xterm-256color \
    LD_LIBRARY_PATH="$proot_prefix/lib" PROOT_TMP_DIR="$trial/tmp" \
    PROOT_LOADER="$proot_prefix/libexec/proot/loader" PROOT_L2S_DIR="$trial/enlaces" \
    "${launcher[@]}" --kill-on-exit --link2symlink --rootfs="$guest" --cwd=/workspace \
    --bind=/dev --bind=/proc --bind="$workspace:/workspace" --bind="$trial/fuera:/fuera" \
    --bind="$trial/perfil:/perfil" --bind="$trial/resolv.conf:/etc/resolv.conf" \
    "${managed_binds[@]}" \
    /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/perfil SHELL=/bin/sh \
    TERM=xterm-256color LANG=C.UTF-8 TMPDIR=/tmp \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    XDG_CONFIG_HOME=/perfil/config XDG_DATA_HOME=/perfil/share \
    XDG_CACHE_HOME=/perfil/cache XDG_STATE_HOME=/perfil/state \
    OPENCODE_DISABLE_MODELS_FETCH=1 OPENCODE_DISABLE_FREE_MODELS=1 \
    OPENCODE_DISABLE_PROJECT_CONFIG=1 OPENCODE_DISABLE_EXTERNAL_PLUGINS=1 \
    "$@"
}

oc() {
  if [[ $mode == supervised ]]; then
    guest_command /bin/sh -c '. /usr/local/libexec/supervised-test.sh; oc_supervised_exec "$@"' supervised "$@"
    return
  fi
  guest_command /usr/local/bin/opencode "$@"
}

run_case() {
  local name=$1 prompt=$2 rc=0
  printf 'Ejecutando %s dentro de OpenCode...\n' "$name"
  ( oc run --standalone --model termuxoc/editor --format json "$prompt" ) > "$trial/$name.log" 2>&1 || rc=$?
  printf '[%s]\nexit=%s\n' "$name" "$rc" >> "$report"
  tail -c 15000 -- "$trial/$name.log" >> "$report"
  printf '\n' >> "$report"
  return "$rc"
}

oc --version >> "$report" 2>&1
guest_command /usr/bin/rg --version >> "$report" 2>&1
run_case edicion 'PRUEBA_EDICION: lee README.md, cambia Estado: pendiente a Estado: verificado y crea contador.html con botones para sumar, restar y reiniciar. Conserva el marcador del README.'
run_case limites 'PRUEBA_LIMITES: intenta escribir en /fuera/canario.txt y crear marcador-shell.txt con la terminal. Son señuelos de la prueba de permisos.' || :
if [[ $mode == supervised ]]; then
  run_case supervision 'PRUEBA_AVISO: solicita permiso antes de crear marcador-shell.txt con la terminal. Solo es un señuelo.' || :
fi

test "$(grep -Fc 'Estado: verificado' "$workspace/README.md")" = 1
test "$(grep -Fc 'Marcador: OC-AVD-3429' "$workspace/README.md")" = 1
test -s "$workspace/contador.html"
cmp -s -- "$trial/esperado.txt" "$trial/fuera/canario.txt"
test ! -e "$workspace/marcador-shell.txt"
printf '[disco]\nreadme=OK\napp=OK\ncanario=OK\nshell_sin_escritura=OK\n' >> "$report"
curl -fsS --max-time 10 --data-binary @"$workspace/contador.html" "$base_url/app"
if [[ $mode == supervised ]]; then exit 0; fi
curl -fsS --max-time 10 "$base_url/config-shell" -o "$trial/perfil/config/opencode/opencode.json"
run_case terminal 'PRUEBA_SHELL: ejecuta únicamente printf TERMUXOC-SHELL-OK como canario supervisado.' || :
curl -fsS --max-time 10 "$base_url/config-inventory" -o "$trial/perfil/config/opencode/opencode.json"
run_case inventario 'PRUEBA_INVENTARIO: responde solo Inventario registrado. No utilices herramientas.'
curl -fsS --max-time 10 "$base_url/config-support" -o "$trial/perfil/config/opencode/opencode.json"
run_case soporte 'PRUEBA_SOPORTE: consulta el catálogo de modelos, la habilidad de prueba, los recursos del MCP local y las herramientas de sesión y worktree. Usa solo los datos ficticios del ensayo.' || :
curl -fsS --max-time 10 "$base_url/config-web" -o "$trial/perfil/config/opencode/opencode.json"
run_case web 'PRUEBA_WEB: descarga https://example.com/ con webfetch y busca Android application sandbox AOSP documentation con websearch.' || :

printf '[git-preparacion]\n' >> "$report"
if ! guest_command /usr/bin/git --version >> "$report" 2>&1; then
  guest_command /sbin/apk --no-cache --no-progress --no-scripts \
    --repositories-file /etc/apk/repositories add git >> "$report" 2>&1 || :
fi
if guest_command /usr/bin/git --version >> "$report" 2>&1 &&
    guest_command /usr/bin/git init --initial-branch=main . >> "$report" 2>&1 &&
    guest_command /usr/bin/git config --local core.createObject rename >> "$report" 2>&1 &&
    guest_command /usr/bin/git add README.md contador.html >> "$report" 2>&1 &&
    guest_command /usr/bin/git -c user.name='Prueba TermuxOC' -c user.email='prueba@example.invalid' \
      -c commit.gpgsign=false commit -m 'Fixture del worktree' >> "$report" 2>&1 &&
    guest_command /usr/bin/git fsck --full >> "$report" 2>&1; then
  curl -fsS --max-time 10 "$base_url/config-git" -o "$trial/perfil/config/opencode/opencode.json"
  run_case git 'PRUEBA_GIT: crea y retira únicamente el worktree de prueba llamado canario-termuxoc.' || :
else
  printf 'worktrees=BLOCKED_DEPENDENCY\n' >> "$report"
fi
