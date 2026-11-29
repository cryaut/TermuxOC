#!/usr/bin/env bash
# Laboratory install that runs on the phone itself. It is the path used when no signed
# distribution exists: the pinned official OpenCode asset and a Debian ARM64 image pinned by
# digest are verified on the device, and the supervised profile from guest/ is applied.
#
# Nothing here reads the environment or the command line to choose a source. The pinned values
# below are the only inputs; tests redefine oc_local_pins after sourcing this file.
#
# Exit codes: 0 ok, 3 phone not supported, 4 dependencies/space/version, 5 name or entry in use,
# 6 already installed, 7 not confirmed, 10 download, 11 integrity, 12 archive layout,
# 13 container install, 14 provisioning, 15 smoke test, 16 commit.

oc_local_here=${BASH_SOURCE[0]}
case $oc_local_here in
  */*) oc_local_here=${oc_local_here%/*} ;;
  *) oc_local_here=. ;;
esac
oc_local_here=$(CDPATH= cd -- "$oc_local_here" && pwd -P)
oc_local_repo=$(CDPATH= cd -- "$oc_local_here/.." && pwd -P)
# shellcheck source=install/dependencies.sh
source "$oc_local_here/dependencies.sh"
source "$oc_local_here/github-source.sh"
source "$oc_local_here/github-update.sh"

# Values mirror manifests/upstream-v2.4.2.json. tests/local-install.test.mjs compares them.
oc_local_pins() {
  oc_pin_tag=v2.4.2
  oc_pin_url=https://github.com/anomalyco/opencode/releases/download/v2.4.2/opencode-linux-arm64.tar.gz
  oc_pin_bytes=128940122
  oc_pin_sha256=bf8d18dde87224629341ff398e76c7c17216b9b406affc728b6c1a5c136abf93
  oc_pin_exe_bytes=269667320
  oc_pin_exe_sha256=4104da08069f6157de98edd609a937ec419eca7252f2d31bc8608060c0834875
  oc_pin_image='debian:13-slim@sha256:65d15c0ac2dd6639a130a05ffaf36b9d60697ef8d07125d79aecaaa9871bc97b'
  oc_pin_pptx_url=https://files.pythonhosted.org/packages/d9/4f/00be2196329ebbff56ce564aa94efb0fbc828d00de250b1980de1a34ab49/python_pptx-1.0.2-py3-none-any.whl
  oc_pin_pptx_bytes=472788
  oc_pin_pptx_sha256=160838e0b8565a8b1f67947675886e9fea18aa5e795db7ae531606d68e785cba
  oc_pin_proot_distro=5.10.3
  oc_pin_free_kib=2097152
  oc_pin_container=oc-termux
}

oc_local_say() { printf '%s\n' "$*"; }
oc_local_err() { printf '%s\n' "$*" >&2; }

oc_local_paths() {
  oc_local_root=$oc_home/.local/share/oc-termux
  oc_local_app=$oc_local_root/app
  oc_local_state=$oc_local_root/state
  oc_local_staging=$oc_local_root/staging
  oc_local_receipt=$oc_local_root/local.receipt
  oc_local_marker=$oc_local_root/install.in-progress
  oc_local_entry=$oc_prefix/bin/oc-termux
}

oc_local_installed() {
  [[ -n ${oc_home-} ]] || return 1
  oc_local_paths
  [[ -f $oc_local_receipt && ! -L $oc_local_receipt ]]
}

# A hard stop for anything that cannot work, and warnings for what is only unvalidated.
oc_local_gate() {
  local raw_release
  oc_local_warnings=()
  case $oc_profile in
    OK) return 0 ;;
    ERR_PROFILE) ;;
    *)
      oc_local_err "Este teléfono no cumple los requisitos mínimos ($oc_profile). Ejecuta: bash install.sh --plan"
      return 3
      ;;
  esac
  if [[ $oc_origin == play ]]; then
    oc_local_err 'Termux de Google Play no está admitido. Instala Termux desde F-Droid o desde GitHub.'
    return 3
  fi
  if [[ $oc_kernel != aarch64 || $oc_android_abi != arm64-v8a || $oc_packages != aarch64 || $oc_process != aarch64 ]]; then
    oc_local_err 'Se requiere ARM64 en el kernel, Android, los paquetes de Termux y el proceso (ERR_ABI).'
    return 3
  fi
  if [[ $oc_origin != fdroid && $oc_origin != github ]]; then
    # Only a Play build is known not to work. An unrecognized channel is unvalidated, not broken.
    printf -v raw_release '%q' "${TERMUX_APK_RELEASE-}"
    oc_local_warnings+=("No se pudo identificar el canal de Termux (TERMUX_APK_RELEASE=$raw_release). Solo F-Droid está validado.")
  fi
  if [[ $oc_api != 34 && $oc_api != 35 ]]; then
    oc_local_warnings+=("Android API $oc_api no está validada (solo 34 y 35).")
  fi
  if [[ $oc_origin == github ]]; then
    oc_local_warnings+=('Termux de GitHub no está validado (solo F-Droid).')
  fi
  if [[ $oc_page_size != 4096 ]]; then
    oc_local_warnings+=("Tamaño de página $oc_page_size no validado (solo 4096). PRoot puede fallar.")
  fi
  return 0
}

oc_local_confirm() {
  local assume_yes=$1 answer warning
  oc_local_say ''
  oc_local_say 'Instalación local de laboratorio. No hay distribución firmada: todo se comprueba en este teléfono.'
  oc_local_say '  · Descarga OpenCode '"$oc_pin_tag"' (ARM64, unos 129 MB) y la biblioteca de PowerPoint, y comprueba su tamaño y SHA-256 fijados.'
  oc_local_say '  · Crea el contenedor Debian 13 ARM64 "'"$oc_pin_container"'" con PRoot-Distro (imagen fijada por digest).'
  oc_local_say '  · Dentro instala con apt (firmado por Debian): Python, bibliotecas de PDF, Word, Excel y web, git y ripgrep (unos 100 MB más).'
  oc_local_say '  · Aplica el perfil supervisado: OpenCode corre sin root y cada comando de terminal te pide permiso.'
  oc_local_say "  · Escribe solo en ~/.local/share/oc-termux, en $oc_local_entry y en el contenedor."
  oc_local_say '  · Si faltan, instala los paquetes de Termux proot y proot-distro (sin actualizar otros).'
  oc_local_say '  · Necesita red y unos 2 GiB libres. Se puede quitar con: oc-termux uninstall'
  for warning in "${oc_local_warnings[@]}"; do oc_local_say "  ! $warning"; done
  if [[ $assume_yes == yes ]]; then return 0; fi
  if [[ ! -t 0 ]]; then
    oc_local_err 'No hay terminal para confirmar. Repite con --yes si aceptas lo anterior.'
    return 7
  fi
  read -r -p '¿Continuar? [s/N] ' answer || return 7
  [[ $answer == s || $answer == S || $answer == y || $answer == Y ]] || { oc_local_err 'Cancelado. No se cambió nada.'; return 7; }
}

oc_local_remove_tree() {
  local path=$1
  [[ $path == "$oc_local_root"/* && ! -L $path ]] || return 0
  rm -rf -- "$path"
}

oc_local_container_exists() {
  local names line
  names=$("$oc_prefix/bin/proot-distro" list --quiet 2>/dev/null) || names=
  while IFS= read -r line; do
    line=${line%$'\r'}
    [[ $line == "$oc_pin_container" ]] && return 0
  done <<< "$names"
  [[ -e $oc_prefix/var/lib/proot-distro/containers/$oc_pin_container ]]
}

oc_local_ensure_proot() {
  local tool plan status candidate
  local -a missing=()
  for tool in curl tar sha256sum stat; do
    [[ -x $oc_prefix/bin/$tool ]] || { oc_local_err "Falta $tool. Ejecuta: pkg install curl tar coreutils"; return 4; }
  done
  for tool in proot proot-distro; do
    [[ -x $oc_prefix/bin/$tool ]] || missing+=("$tool")
  done
  if (( ${#missing[@]} == 0 )); then return 0; fi
  # Do not install a PRoot-Distro that this installer cannot use. Ask the repository first.
  for tool in "${missing[@]}"; do
    if [[ $tool == proot-distro ]]; then
      candidate=$(oc_local_candidate)
      if [[ $candidate != "$oc_pin_proot_distro" ]]; then
        oc_local_wrong_repository "${candidate:-desconocida}"
        return 4
      fi
    fi
  done
  oc_local_say "Instalando paquetes de Termux: ${missing[*]}"
  plan=$(LC_ALL=C "$oc_prefix/bin/apt-get" -s --no-install-recommends install "${missing[@]}" 2>&1) || {
    oc_local_err 'APT no pudo planear la instalación. Ejecuta: pkg update, y repite.'
    return 4
  }
  status=$(oc_apt_plan_status <<< "$plan") || {
    oc_local_err "APT necesita cambios en otros paquetes ($status). No los hago por ti: ejecuta pkg update && pkg upgrade, y repite."
    return 4
  }
  "$oc_prefix/bin/apt-get" install -y --no-install-recommends "${missing[@]}" || {
    oc_local_err 'Falló la instalación de los paquetes de Termux.'
    return 4
  }
}

# Version of proot-distro that the configured Termux repository would install (empty if unknown).
oc_local_candidate() {
  local line policy
  policy=$(LC_ALL=C "$oc_prefix/bin/apt-cache" policy proot-distro 2>/dev/null) || return 0
  while IFS= read -r line; do
    line=${line%$'\r'}
    if [[ $line =~ ^[[:space:]]*Candidate:[[:space:]]+([0-9][0-9A-Za-z.+:~-]*)$ ]]; then
      printf '%s\n' "${BASH_REMATCH[1]}"
      return 0
    fi
  done <<< "$policy"
}

oc_local_wrong_repository() {
  oc_local_err "Tu repositorio de Termux ofrece proot-distro $1 y esta instalación necesita $oc_pin_proot_distro."
  oc_local_err 'No cambié nada. Cambia a un repositorio oficial actual y repite:'
  oc_local_err '  termux-change-repo'
  oc_local_err '  pkg update'
  oc_local_err '  pkg install proot-distro'
}

oc_local_check_proot_distro() {
  local help flag installed candidate
  help=$("$oc_prefix/bin/proot-distro" run --help 2>&1) || true
  if [[ $help != *"PRoot-Distro version '$oc_pin_proot_distro' by"* ]]; then
    installed=desconocida
    if [[ $help =~ PRoot-Distro\ version\ \'([0-9][0-9A-Za-z.+-]*)\' ]]; then installed=${BASH_REMATCH[1]}; fi
    candidate=$(oc_local_candidate)
    if [[ $candidate == "$oc_pin_proot_distro" ]]; then
      oc_local_err "Tienes PRoot-Distro $installed y se necesita $oc_pin_proot_distro. Tu repositorio la ofrece. Ejecuta: pkg install proot-distro, y repite."
    else
      oc_local_err "Tienes PRoot-Distro $installed y se necesita $oc_pin_proot_distro."
      oc_local_wrong_repository "${candidate:-desconocida}"
    fi
    return 4
  fi
  for flag in --isolated --bind --user --work-dir; do
    [[ $help == *"$flag"* ]] || { oc_local_err "Esta versión de PRoot-Distro no ofrece $flag."; return 4; }
  done
}

oc_local_verify_file() {
  local file=$1 bytes=$2 expected=$3 size hash
  size=$("$oc_prefix/bin/stat" -c %s -- "$file") || return 1
  [[ $size == "$bytes" ]] || return 1
  hash=$("$oc_prefix/bin/sha256sum" -- "$file") || return 1
  [[ ${hash%% *} == "$expected" ]]
}

# Downloads one pinned file over HTTPS and refuses it unless size and SHA-256 match.
# Arguments: url, destination, exact size in bytes, sha256. Returns 10 (download) or 11 (integrity).
oc_local_fetch() {
  local url=$1 dest=$2 bytes=$3 sha=$4
  local -a options=(-q --fail --show-error --location --proto '=https' --proto-redir '=https' --max-redirs 5
    --connect-timeout 30 --max-time 3600 --retry 2 --max-filesize "$bytes")
  if [[ -t 2 ]]; then options+=(--progress-bar); else options+=(--silent); fi
  "$oc_prefix/bin/curl" "${options[@]}" --output "$dest" "$url" || {
    oc_local_err 'Falló la descarga. Comprueba la conexión y repite.'
    return 10
  }
  oc_local_verify_file "$dest" "$bytes" "$sha" || {
    oc_local_err "La descarga no coincide con el tamaño ni el SHA-256 fijados. No se usó: ${url##*/}"
    return 11
  }
}

oc_local_cleanup() {
  if [[ ${oc_local_created_container-0} == 1 ]] && oc_local_container_exists; then
    "$oc_prefix/bin/proot-distro" remove --quiet "$oc_pin_container" >/dev/null 2>&1 ||
      oc_local_err "No pude retirar el contenedor $oc_pin_container. Ejecuta: proot-distro remove $oc_pin_container"
  fi
  if [[ ${oc_local_created_entry-0} == 1 ]]; then rm -f -- "$oc_local_entry"; fi
  rm -f -- "$oc_local_entry.new" "$oc_local_receipt.new"
  if [[ ${oc_local_created_app-0} == 1 ]]; then oc_local_remove_tree "$oc_local_app"; fi
  # A receipt only counts for a finished install, and this runs only for an unfinished one.
  rm -f -- "$oc_local_receipt"
  oc_local_remove_tree "$oc_local_staging"
  # Keep the marker while a container is left, so that the next run can recognize and retry it.
  if ! oc_local_container_exists; then rm -f -- "$oc_local_marker"; fi
  rmdir -- "$oc_local_root/state" "$oc_local_root" 2>/dev/null || true
}

# Signal handler for an install in progress. SIGKILL cannot be caught: oc_local_recover handles it.
oc_local_interrupted() {
  local name=$1 code=$2
  trap - INT TERM HUP
  oc_local_err ''
  oc_local_err "Instalación interrumpida ($name). Limpiando lo creado ..."
  oc_local_cleanup
  exit "$code"
}

# True for a container that an interrupted install of ours left behind: the marker exists and the
# container is either incomplete (no manifest yet) or records the pinned image digest.
oc_local_container_is_ours() {
  local manifest=$oc_prefix/var/lib/proot-distro/containers/$oc_pin_container/manifest.json
  local digest=${oc_pin_image##*@}
  [[ -f $oc_local_marker && ! -L $oc_local_marker ]] || return 1
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  if [[ -L $manifest ]]; then return 1; fi
  if [[ ! -e $manifest ]]; then return 0; fi
  [[ -f $manifest ]] && grep -Fq -- "$digest" "$manifest"
}

# Cleans what a killed install left. Never touches a container that is not recognizably ours.
oc_local_recover() {
  [[ -e $oc_local_marker || -L $oc_local_marker ]] || return 0
  oc_local_say 'Se encontró una instalación anterior interrumpida. Limpiando lo que dejó ...'
  if oc_local_container_exists; then
    if ! oc_local_container_is_ours; then
      oc_local_err "Existe un contenedor $oc_pin_container que no coincide con esta instalación. No lo toco."
      return 5
    fi
    "$oc_prefix/bin/proot-distro" remove --quiet "$oc_pin_container" >/dev/null 2>&1 || {
      oc_local_err "No pude retirar el contenedor $oc_pin_container. Ejecuta: proot-distro remove $oc_pin_container"
      return 5
    }
  fi
  oc_local_remove_tree "$oc_local_staging"
  oc_local_remove_tree "$oc_local_app"
  rm -f -- "$oc_local_entry.new" "$oc_local_receipt.new" "$oc_local_marker"
}

oc_local_steps() {
  local pd=$oc_prefix/bin/proot-distro
  local archive=$oc_local_staging/opencode.tar.gz exe=$oc_local_staging/opencode
  local wheel_name=${oc_pin_pptx_url##*/}
  local wheel=$oc_local_staging/$wheel_name
  local guest=$oc_local_repo/guest listing index
  local -a sources destinations

  oc_local_say "1/5 Descargando OpenCode $oc_pin_tag y la biblioteca de PowerPoint ..."
  oc_local_fetch "$oc_pin_url" "$archive" "$oc_pin_bytes" "$oc_pin_sha256" || return $?
  oc_local_fetch "$oc_pin_pptx_url" "$wheel" "$oc_pin_pptx_bytes" "$oc_pin_pptx_sha256" || return $?
  listing=$("$oc_prefix/bin/tar" -tzf "$archive") || { oc_local_err 'No se pudo leer el archivo descargado.'; return 12; }
  if [[ $listing != opencode ]]; then
    oc_local_err 'El archivo descargado no contiene solo el ejecutable esperado.'
    return 12
  fi
  "$oc_prefix/bin/tar" -xzOf "$archive" -- opencode > "$exe" || { oc_local_err 'No se pudo extraer el ejecutable.'; return 12; }
  oc_local_verify_file "$exe" "$oc_pin_exe_bytes" "$oc_pin_exe_sha256" || {
    oc_local_err 'El ejecutable extraído no coincide con el SHA-256 fijado. No se usó.'
    return 11
  }
  chmod 0500 -- "$exe" || return 12
  rm -f -- "$archive"

  oc_local_say '2/5 Creando el contenedor Debian 13 ARM64 (descarga la imagen fijada) ...'
  oc_local_created_container=1
  "$pd" install --name "$oc_pin_container" --architecture aarch64 "$oc_pin_image" || {
    oc_local_err 'PRoot-Distro no pudo instalar la imagen de Debian.'
    return 13
  }

  oc_local_say '3/5 Instalando Python, git, ripgrep, OpenCode y el perfil supervisado en el contenedor ...'
  sources=("$exe" "$guest/lab-entrypoint.sh" "$guest/supervised-env.sh" "$guest/supervised-config.json" "$guest/provision.sh"
    "$guest/environment.md" "$guest/pkg-helper.sh" "$guest/preview.py" "$wheel")
  destinations=(/tmp/oc-opencode /tmp/oc-lab-entrypoint.sh /tmp/oc-supervised-env.sh /tmp/oc-supervised-config.json /tmp/oc-provision.sh
    /tmp/oc-environment.md /tmp/oc-pkg-helper.sh /tmp/oc-preview.py "/tmp/$wheel_name")
  for index in "${!sources[@]}"; do
    [[ -f ${sources[index]} ]] || { oc_local_err "Falta ${sources[index]}"; return 14; }
    "$pd" copy "${sources[index]}" "$oc_pin_container:${destinations[index]}" || {
      oc_local_err "No se pudo copiar ${destinations[index]} al contenedor."
      return 14
    }
  done
  "$pd" login --isolated "$oc_pin_container" -- /bin/sh /tmp/oc-provision.sh || {
    oc_local_err 'Falló la configuración dentro del contenedor.'
    return 14
  }

  oc_local_say '4/5 Probando el contenedor con el usuario sin privilegios ...'
  oc_local_smoke "$oc_pin_tag"
}

oc_local_smoke() {
  local expected_tag=$1 workspace=$oc_local_staging/smoke-workspace
  local pd=$oc_prefix/bin/proot-distro out
  mkdir -m 700 -- "$workspace" || return 15
  out=$("$pd" login --isolated --user oc-termux --bind "$workspace:/workspace" --work-dir /workspace \
    "$oc_pin_container" -- /usr/local/libexec/oc-termux-lab --self-test 2>&1) || {
    oc_local_err "La prueba interna falló:"
    oc_local_err "$out"
    return 15
  }
  out=$("$pd" login --isolated --user oc-termux --bind "$workspace:/workspace" --work-dir /workspace \
    "$oc_pin_container" -- /usr/local/libexec/oc-termux-lab --version 2>&1) || {
    oc_local_err "OpenCode no arrancó: $out"
    return 15
  }
  if ! grep -Fxq "opencode $expected_tag" <<< "$out"; then
    oc_local_err "Versión inesperada de OpenCode: $out"
    return 15
  fi
  out=$("$pd" login --isolated --user oc-termux --bind "$workspace:/workspace" --work-dir /workspace \
    "$oc_pin_container" -- /usr/local/libexec/oc-termux-lab --python-test 2>&1) || {
    oc_local_err "Python o sus bibliotecas no funcionan en el contenedor: $out"
    return 15
  }
  if ! grep -Fxq 'python-libs=OK' <<< "$out"; then
    oc_local_err "Prueba de Python inesperada: $out"
    return 15
  fi
}

oc_local_write_app() {
  local file
  install -d -m 700 -- "$oc_local_app" "$oc_local_app/launcher" "$oc_local_app/install" || return 1
  oc_local_created_app=1
  for file in launcher/oc-termux launcher/workspace.sh install/platform.sh install/local.sh \
      install/dependencies.sh install/github-source.sh install/github-update.sh; do
    cp -- "$oc_local_repo/$file" "$oc_local_app/$file" || return 1
  done
  chmod 0600 -- "$oc_local_app/launcher/workspace.sh" "$oc_local_app/install/"*.sh || return 1
  chmod 0700 -- "$oc_local_app/launcher/oc-termux"
}

oc_local_write_entry() {
  {
    printf '%s\n' '#!/data/data/com.termux/files/usr/bin/bash'
    printf '%s\n' '# oc-termux-wrapper: gestionado por install.sh --local'
    printf 'root=%q\n' "$oc_local_root"
    printf '%s\n' 'source "$root/app/install/github-update.sh" || exit 4'
    printf '%s\n' 'oc_update_dispatch "$root" "$@"'
  } > "$oc_local_entry.new" || return 1
  chmod 0755 -- "$oc_local_entry.new" || { rm -f -- "$oc_local_entry.new"; return 1; }
  mv -- "$oc_local_entry.new" "$oc_local_entry" || { rm -f -- "$oc_local_entry.new"; return 1; }
  oc_local_created_entry=1
}

oc_local_write_receipt() {
  {
    printf 'tag=%s\n' "$oc_pin_tag"
    printf 'container=%s\n' "$oc_pin_container"
    printf 'image=%s\n' "$oc_pin_image"
    printf 'asset_sha256=%s\n' "$oc_pin_sha256"
    printf 'executable_sha256=%s\n' "$oc_pin_exe_sha256"
    printf 'proot_distro=%s\n' "$oc_pin_proot_distro"
  } > "$oc_local_receipt.new" || return 1
  mv -- "$oc_local_receipt.new" "$oc_local_receipt" || { rm -f -- "$oc_local_receipt.new"; return 1; }
  chmod 0600 -- "$oc_local_receipt" || return 1
}

oc_local_commit() {
  install -d -m 700 -- "$oc_local_state" || return 1
  oc_local_write_app && oc_local_write_entry && oc_local_write_receipt
}

# Arguments: yes|no (assume consent). Needs oc_probe_platform to have run.
oc_local_install() {
  local assume_yes=${1-no} rc=0
  oc_local_pins
  oc_local_paths
  oc_local_created_container=0 oc_local_created_app=0 oc_local_created_entry=0
  oc_local_gate || return $?
  if [[ -e $oc_local_receipt || -L $oc_local_receipt ]]; then
    oc_local_err 'Ya hay una instalación local. Para repetirla ejecuta primero: oc-termux uninstall'
    return 6
  fi
  if [[ -e $oc_local_entry || -L $oc_local_entry ]] && ! grep -q '^# oc-termux-wrapper' "$oc_local_entry" 2>/dev/null; then
    oc_local_err "Ya existe $oc_local_entry y no es de TermuxOC. No lo toco."
    return 5
  fi
  if [[ ! ${oc_free_kib-} =~ ^[0-9]+$ ]] || (( oc_free_kib < oc_pin_free_kib )); then
    oc_local_err "Espacio libre insuficiente: se necesitan ${oc_pin_free_kib} KiB y hay ${oc_free_kib-desconocido}."
    return 4
  fi
  oc_local_confirm "$assume_yes" || return $?
  oc_local_ensure_proot || return $?
  oc_local_check_proot_distro || return $?
  oc_local_recover || return $?
  if oc_local_container_exists; then
    oc_local_err "Ya existe un contenedor llamado $oc_pin_container que no es de esta instalación. No lo toco."
    return 5
  fi
  trap 'oc_local_interrupted INT 130' INT
  trap 'oc_local_interrupted TERM 143' TERM
  trap 'oc_local_interrupted HUP 129' HUP
  install -d -m 700 -- "$oc_local_root" || { trap - INT TERM HUP; oc_local_err 'No se pudo crear la carpeta de TermuxOC.'; return 16; }
  printf 'container=%s\nimage=%s\n' "$oc_pin_container" "$oc_pin_image" > "$oc_local_marker" || {
    trap - INT TERM HUP
    oc_local_err 'No se pudo escribir la marca de instalación.'
    return 16
  }
  oc_local_remove_tree "$oc_local_staging"
  install -d -m 700 -- "$oc_local_staging" || { trap - INT TERM HUP; oc_local_cleanup; oc_local_err 'No se pudo crear la carpeta temporal.'; return 16; }
  if oc_local_steps; then
    oc_local_say '5/5 Dejando el comando oc-termux listo ...'
    oc_local_commit || rc=16
  else
    rc=$?
  fi
  if (( rc != 0 )); then
    trap - INT TERM HUP
    oc_local_err "Instalación interrumpida (código $rc). Limpiando lo creado ..."
    oc_local_cleanup
    return "$rc"
  fi
  trap - INT TERM HUP
  rm -f -- "$oc_local_marker"
  oc_local_remove_tree "$oc_local_staging"
  oc_local_say ''
  oc_local_say 'Listo. Crea un proyecto privado y ábrelo:'
  oc_local_say '  oc-termux project mi-proyecto'
  oc_local_say '  oc-termux open --workspace ~/projects/mi-proyecto'
  oc_local_say 'OpenCode pide aprobación para la terminal y las consultas web por defecto.'
}

# Opens a validated project in the supervised container. Arguments: absolute project path.
oc_local_open() {
  local path=$1 directory identity workspace key state marker
  if [[ ${oc_host-} != android || $EUID == 0 || -z ${oc_home-} || -z ${oc_prefix-} ]]; then
    oc_local_err "${oc_profile-ERR_HOST}"
    return 3
  fi
  oc_local_gate || return $?
  oc_local_load_receipt || return $?
  if ! oc_workspace_snapshot "$path" "$oc_home" "$oc_prefix/bin/stat"; then
    oc_local_err "$oc_workspace_reason"
    return 5
  fi
  workspace=$oc_workspace_path
  identity=$oc_workspace_identity
  key=$("$oc_prefix/bin/sha256sum" <<< "$workspace") || return 5
  key=${key%% *}
  state=$oc_local_state/projects/$key
  for directory in "$oc_local_state" "$oc_local_state/projects" "$state"; do
    if [[ ! -e $directory && ! -L $directory ]]; then
      mkdir -m 0700 -- "$directory" 2>/dev/null || [[ -d $directory ]] || {
        oc_local_err 'No se pudo crear el estado del proyecto.'
        return 5
      }
    fi
    oc_workspace_directory "$directory" "$oc_prefix/bin/stat" || {
      oc_local_err 'Estado del proyecto inválido.'
      return 5
    }
  done
  marker=$state/.termuxoc-state
  if [[ ! -e $marker && ! -L $marker ]]; then
    (umask 077; set -o noclobber; printf 'supervised-v1\n' > "$marker") 2>/dev/null || [[ -f $marker ]] || return 5
  fi
  [[ ! -L $marker && -f $marker ]] && grep -Fxq 'supervised-v1' "$marker" || {
    oc_local_err 'Marca de estado del proyecto inválida.'
    return 5
  }
  if ! oc_workspace_revalidate "$workspace" "$oc_home" "$oc_prefix/bin/stat" "$identity"; then
    oc_local_err "$oc_workspace_reason"
    return 5
  fi
  exec "$oc_prefix/bin/proot-distro" login --isolated --user oc-termux \
    --bind "$workspace:/workspace" --bind "$state:/oc-termux-state" --work-dir /workspace \
    "$oc_pin_container" -- /usr/local/libexec/oc-termux-lab --open
}

oc_local_validate_root() {
  local directory
  for directory in "$oc_home/.local" "$oc_home/.local/share" "$oc_local_root"; do
    oc_workspace_directory "$directory" "$oc_prefix/bin/stat" || {
      oc_local_err 'Ruta de la instalación local inválida.'
      return 4
    }
  done
}

oc_local_use_release() {
  local release=$1 releases=$oc_local_root/releases
  oc_local_app=$oc_local_root/app
  oc_local_receipt=$oc_local_root/local.receipt
  oc_pin_container=oc-termux
  if [[ $release == base ]]; then return 0; fi
  [[ $release =~ ^r[1-9][0-9]{0,8}$ ]] || return 4
  oc_workspace_directory "$releases" "$oc_prefix/bin/stat" &&
    oc_workspace_directory "$releases/$release" "$oc_prefix/bin/stat" || return 4
  oc_local_app=$releases/$release/app
  oc_local_receipt=$releases/$release/local.receipt
  oc_pin_container=oc-termux-$release
}

oc_local_read_receipt() {
  local line container=
  oc_receipt_tag=
  [[ -f $oc_local_receipt && ! -L $oc_local_receipt ]] || { oc_local_err 'No hay instalación local.'; return 4; }
  while IFS= read -r line || [[ -n $line ]]; do
    case $line in
      container=*) container=${line#container=} ;;
      tag=*) oc_receipt_tag=${line#tag=} ;;
    esac
  done < "$oc_local_receipt"
  if [[ $container != "$oc_pin_container" || ! $oc_receipt_tag =~ ^v[0-9][A-Za-z0-9.-]*$ ]]; then
    oc_local_err 'Recibo de instalación inválido.'
    return 4
  fi
  if [[ ${1-} != allow-missing ]]; then
    oc_local_container_exists || { oc_local_err "Falta el contenedor $container. Reinstala con: bash install.sh --local"; return 4; }
  fi
}

# Choose the same slot as the stable launcher, even if an update commits during startup.
oc_local_load_receipt() {
  local release
  oc_local_pins
  oc_local_paths
  oc_local_validate_root || return $?
  oc_update_read_state "$oc_local_root" || return 4
  release=$oc_update_current
  case $oc_local_repo in
    "$oc_local_root/app") release=base ;;
    "$oc_local_root/releases/"*/app)
      release=${oc_local_repo#"$oc_local_root/releases/"}
      release=${release%/app}
      ;;
  esac
  oc_local_use_release "$release" && oc_local_read_receipt
}

# Resolves a project name to its validated private folder. Sets oc_lp_workspace.
oc_local_project() {
  local name=$1
  if [[ $name == */* || $name == *:* || $name == *\\* || $name =~ [[:cntrl:]] ]] || ! oc_workspace_component "$name"; then
    oc_local_err 'Nombre de proyecto no válido.'
    return 5
  fi
  if ! oc_workspace_snapshot "$oc_home/projects/$name" "$oc_home" "$oc_prefix/bin/stat"; then
    oc_local_err "No se puede usar el proyecto «$name» ($oc_workspace_reason). Créalo con: oc-termux project $name"
    return 5
  fi
  oc_lp_workspace=$oc_workspace_path
}

# oc-termux export PROJECT RELATIVE_FILE: shares one file from a project with an Android app.
# The path must stay inside the project with no symbolic link on the way, because code that ran
# inside the container could have planted a link that points at a private file of Termux.
oc_local_export() {
  local project=$1 relative=$2 component partial full canonical
  local -a parts=()
  oc_local_load_receipt || return $?
  oc_local_project "$project" || return $?
  if [[ -z $relative || $relative == /* || $relative == */ || $relative == *//* || $relative == *:* \
      || $relative == *\\* || $relative =~ [[:cntrl:]] ]]; then
    oc_local_err 'Ruta del archivo no válida. Usa una ruta relativa al proyecto, por ejemplo: salida/informe.pdf'
    return 5
  fi
  IFS=/ read -r -a parts <<< "$relative"
  partial=$oc_lp_workspace
  for component in "${parts[@]}"; do
    oc_workspace_component "$component" || { oc_local_err "Componente no permitido en la ruta: $component"; return 5; }
    partial=$partial/$component
    if [[ -L $partial ]]; then oc_local_err 'La ruta contiene un enlace simbólico. No se comparte.'; return 5; fi
  done
  full=$partial
  [[ -f $full ]] || { oc_local_err "No existe un archivo en $relative dentro del proyecto."; return 5; }
  canonical=$("$oc_prefix/bin/realpath" -e -- "$full") || return 5
  if [[ $canonical != "$full" ]]; then oc_local_err 'La ruta no resuelve dentro del proyecto. No se comparte.'; return 5; fi
  [[ -x $oc_prefix/bin/termux-open ]] || { oc_local_err 'Falta termux-open. Ejecuta: pkg install termux-tools'; return 4; }
  oc_local_say "Compartiendo $relative. Elige la app en la hoja de Android."
  "$oc_prefix/bin/termux-open" --send "$full"
}

# oc-termux serve PROJECT [PORT]: static preview of the project's salida/web folder.
oc_local_serve() {
  local project=$1 port=${2-8000} web identity
  oc_local_load_receipt || return $?
  oc_local_project "$project" || return $?
  if [[ ! $port =~ ^[0-9]{4,5}$ ]] || (( 10#$port < 1024 || 10#$port > 65535 )); then
    oc_local_err 'El puerto debe ser un número entre 1024 y 65535.'
    return 2
  fi
  port=$((10#$port))
  web=$oc_lp_workspace/salida/web
  if ! oc_workspace_snapshot "$web" "$oc_home" "$oc_prefix/bin/stat" || [[ ! -f $web/index.html || -L $web/index.html ]]; then
    oc_local_err 'Guarda index.html en salida/web/ dentro del proyecto. Usa carpetas y archivos regulares.'
    return 5
  fi
  identity=$oc_workspace_identity
  if ! oc_workspace_revalidate "$web" "$oc_home" "$oc_prefix/bin/stat" "$identity"; then
    oc_local_err "$oc_workspace_reason"
    return 5
  fi
  exec "$oc_prefix/bin/proot-distro" login --isolated --user oc-termux \
    --bind "$web:/workspace" --work-dir /workspace \
    "$oc_pin_container" -- python3 /usr/local/libexec/oc-termux-preview.py "$port"
}

# oc-termux pkg NAME...: installs Debian packages in the container after you read the plan.
# Arguments: yes|no (tests only; the command line never passes yes), then package names.
oc_local_pkg() {
  local assume_yes=$1 name plan answer line
  shift
  if (( $# < 1 || $# > 20 )); then oc_local_err 'Indica de 1 a 20 paquetes de Debian.'; return 2; fi
  for name in "$@"; do
    if [[ ! $name =~ ^[a-z0-9][a-z0-9+.-]{0,63}$ || $name == *- ]]; then
      oc_local_err "Nombre de paquete no válido: $name"
      return 2
    fi
  done
  oc_local_load_receipt || return $?
  oc_local_say "Consultando a Debian qué se instalaría: $*"
  plan=$("$oc_prefix/bin/proot-distro" login --isolated "$oc_pin_container" -- /usr/local/libexec/oc-termux-pkg plan "$@" 2>&1) || {
    oc_local_err 'Debian no pudo planear la instalación:'
    oc_local_err "$plan"
    return 4
  }
  while IFS= read -r line; do
    case $line in
      Remv\ *|Purg\ *) oc_local_err "El plan quitaría un paquete ($line). No lo hago."; return 4 ;;
      Inst\ *|[0-9]*\ upgraded,*) oc_local_say "  $line" ;;
    esac
  done <<< "$plan"
  oc_local_say 'Los paquetes vienen de los repositorios de Debian, con firma verificada por apt.'
  if [[ $assume_yes != yes ]]; then
    if [[ ! -t 0 ]]; then oc_local_err 'No hay terminal para confirmar.'; return 7; fi
    read -r -p '¿Instalar? [s/N] ' answer || return 7
    [[ $answer == s || $answer == S || $answer == y || $answer == Y ]] || { oc_local_err 'Cancelado. No se cambió nada.'; return 7; }
  fi
  "$oc_prefix/bin/proot-distro" login --isolated "$oc_pin_container" -- /usr/local/libexec/oc-termux-pkg install "$@" || {
    oc_local_err 'La instalación falló.'
    return 4
  }
  oc_local_say 'Listo. OpenCode ya puede usar esos paquetes.'
}

# Removes the container, the command and the app copy. Projects and per-project state stay.
oc_local_uninstall() (
  local path release
  local -a releases=()
  oc_local_pins
  oc_local_paths
  oc_local_validate_root || return $?
  if [[ -e $oc_local_root/github.lock || -L $oc_local_root/github.lock || -e $oc_local_root/github-active ]]; then
    oc_update_lock || return $?
  fi
  oc_update_read_state "$oc_local_root" || return 4
  if [[ -e $oc_local_root/releases || -L $oc_local_root/releases ]]; then
    oc_workspace_directory "$oc_local_root/releases" "$oc_prefix/bin/stat" || return 4
    for path in "$oc_local_root/releases"/r*; do
      [[ -e $path || -L $path ]] || continue
      release=${path##*/}
      oc_local_use_release "$release" && oc_local_read_receipt allow-missing || return 4
      releases+=("$release")
    done
  fi
  oc_local_use_release base && oc_local_read_receipt allow-missing || return 4
  if [[ -e $oc_local_root/github-active ]]; then
    oc_update_write_state base none "$oc_update_highest" || return 16
  fi
  for release in "${releases[@]}" base; do
    oc_local_use_release "$release" || return $?
    if oc_local_container_exists; then
      "$oc_prefix/bin/proot-distro" remove --quiet "$oc_pin_container" || {
        oc_local_err "No se pudo quitar el contenedor $oc_pin_container."
        return 4
      }
    fi
    if [[ $release != base ]]; then
      oc_local_remove_tree "$oc_local_root/releases/$release" || return 16
    fi
  done
  if [[ -e $oc_local_entry ]] && grep -q '^# oc-termux-wrapper' "$oc_local_entry" 2>/dev/null; then
    rm -f -- "$oc_local_entry"
  fi
  oc_local_remove_tree "$oc_local_app"
  rm -f -- "$oc_local_receipt" "$oc_local_marker" "$oc_local_root/github-token"
  oc_local_say 'Desinstalado. Se conservan tus proyectos (~/projects) y el estado de OpenCode.'
  oc_local_say "Para borrar también el estado: rm -rf $oc_local_state"
)
