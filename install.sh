#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Uso: bash ./install.sh [--plan | --with-deps | --local [--yes] | --help]'
}

assume_yes=no
if (( $# > 2 )); then
  usage >&2
  exit 2
fi
if (( $# == 2 )); then
  # The only two-argument form is the confirmation of the local install.
  if [[ $1 != --local || $2 != --yes ]]; then
    usage >&2
    exit 2
  fi
  assume_yes=yes
fi

case ${1-} in
  -h|--help) usage; exit 0 ;;
  --plan|--with-deps|--local|'') ;;
  *) usage >&2; exit 2 ;;
esac

source_dir=${BASH_SOURCE[0]}
case $source_dir in
  */*) source_dir=${source_dir%/*}/ ;;
  *) source_dir=. ;;
esac
source_dir=$(CDPATH= cd -- "$source_dir" && pwd -P)
# shellcheck source=install/platform.sh
source "$source_dir/install/platform.sh"
oc_probe_platform

if [[ ${1-} == --local ]]; then
  # shellcheck source=install/local.sh
  source "$source_dir/install/local.sh"
  oc_local_install "$assume_yes"
  exit $?
fi

printf '%s\n' 'Candidato de laboratorio: OpenCode v2.4.2 / Debian 13 ARM64 / PRoot-Distro'
printf 'Plataforma: %s\nPerfil de laboratorio: %s\n' "$oc_host" "$oc_profile"
if [[ -n ${oc_home-} ]]; then
  printf 'Canal declarado: %q\n' "$oc_origin"
  printf 'Android API: %q · página: %q bytes\n' "${oc_api:-unknown}" "${oc_page_size:-unknown}"
  printf 'ABI kernel: %q · Android: %q · paquetes: %q · proceso: %q\n' \
    "${oc_kernel:-unknown}" "${oc_android_abi:-unknown}" "${oc_packages:-unknown}" "${oc_process:-unknown}"
  printf 'Estado previsto: %q\nEntrada prevista: %q\n' \
    "$oc_home/.local/share/oc-termux" "$oc_prefix/bin/oc-termux"
  printf 'Espacio libre: %s KiB (presupuesto preliminar mínimo: 2097152 KiB)\n' "$oc_free_kib"
  for dependency in "${oc_dependencies[@]}"; do
    printf 'Ejecutable pendiente: %s\n' "$dependency"
  done
fi
printf '%s\n' 'Instalación: BLOCKED · faltan el invitado verificado y un perfil Android validado.'

if [[ ${1-} == --plan ]]; then
  [[ $oc_profile == OK ]] && exit 0
  exit 3
fi
exit 4
