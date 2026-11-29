#!/usr/bin/env bash
# The base launcher stays installed. This record selects a fully provisioned app and
# container together, and keeps the highest accepted revision even after rollback.
oc_update_read_state() {
  local root=$1 record=$1/github-active
  local entry='(base|r[1-9][0-9]{0,8})' sequence='(0|[1-9][0-9]{0,8})'
  local value
  oc_update_current=base oc_update_previous=none oc_update_highest=0
  [[ ! -L $record ]] || return 1
  if [[ ! -e $record ]]; then return 0; fi
  [[ -f $record ]] || return 1
  value=$(<"$record") || return 1
  [[ $value =~ ^$entry\ (none|$entry)\ $sequence$ ]] || return 1
  read -r oc_update_current oc_update_previous oc_update_highest <<< "$value"
  if [[ $oc_update_current == r* ]] && (( oc_update_highest < ${oc_update_current#r} )); then return 1; fi
  if [[ $oc_update_previous == r* ]] && (( oc_update_highest < ${oc_update_previous#r} )); then return 1; fi
  [[ $oc_update_current != "$oc_update_previous" ]]
}

oc_update_write_state() {
  local temporary
  temporary=$(mktemp -- "$oc_local_root/.github-active.XXXXXXXX") || return 1
  if ! printf '%s %s %s\n' "$@" > "$temporary" ||
      ! mv -fT -- "$temporary" "$oc_local_root/github-active"; then
    rm -f -- "$temporary"
    return 1
  fi
}

oc_update_dispatch() {
  local root=$1 app
  shift
  if ! oc_update_read_state "$root"; then
    printf '%s\n' 'Registro de versiones de TermuxOC inválido.' >&2
    return 4
  fi
  app=$root/app
  if [[ $oc_update_current != base ]]; then
    if [[ -L $root/releases || -L $root/releases/$oc_update_current ]]; then return 4; fi
    app=$root/releases/$oc_update_current/app
  fi
  if [[ -L $app || -L $app/launcher || -L $app/launcher/oc-termux || ! -f $app/launcher/oc-termux ]]; then
    printf '%s\n' 'No se pudo localizar el lanzador de TermuxOC.' >&2
    return 4
  fi
  exec bash "$app/launcher/oc-termux" "$@"
}

oc_update_lock() {
  local lock=$oc_local_root/github.lock
  if [[ ! -x $oc_prefix/bin/flock ]]; then
    oc_local_err 'Falta flock. Instálalo en Termux con: pkg install util-linux'
    return 4
  fi
  [[ ! -L $lock && ( ! -e $lock || -f $lock ) ]] || return 4
  if [[ ! -e $lock ]]; then
    (umask 077; set -o noclobber; : > "$lock") 2>/dev/null || [[ -f $lock ]] || return 4
  fi
  [[ ! -L $lock ]] || return 4
  exec {oc_update_fd}< "$lock" || return 4
  if ! "$oc_prefix/bin/flock" -xn "$oc_update_fd"; then
    oc_local_err 'Hay otra operación de versiones en curso. Repite cuando termine.'
    return 8
  fi
}

oc_update_preflight() {
  oc_local_pins
  oc_local_paths
  oc_local_gate || return $?
  oc_local_validate_root || return $?
  [[ -f $oc_local_root/local.receipt && ! -L $oc_local_root/local.receipt ]] || return 4
  oc_update_lock || return $?
  oc_update_read_state "$oc_local_root" || { oc_local_err 'Registro de versiones inválido.'; return 4; }
}

oc_update_trust() (
  oc_update_preflight || return $?
  oc_github_configure "$@"
)

oc_update_token() (
  oc_update_preflight || return $?
  oc_github_set_token "$1"
)

oc_update_discard() {
  local work=$1 revision=$2 expected=oc-termux-$2 slot=$oc_local_root/releases/$2
  local oc_local_marker=$1/container.pending oc_pin_container=$expected oc_pin_image line digest
  [[ -f $oc_local_marker && ! -L $oc_local_marker ]] || return 1
  {
    IFS= read -r line && IFS= read -r digest
  } < "$oc_local_marker" || return 1
  [[ $line == "container=$expected" && $digest =~ ^image=sha256:[0-9a-f]{64}$ ]] || return 1
  oc_pin_image=${digest#image=}
  if [[ -e $slot || -L $slot ]]; then
    oc_workspace_directory "$slot" "$oc_prefix/bin/stat" &&
      [[ -f $slot/created-by && ! -L $slot/created-by && $(<"$slot/created-by") == "${work##*/}" ]] || return 1
  fi
  if oc_local_container_exists; then
    oc_local_container_is_ours &&
      "$oc_prefix/bin/proot-distro" remove --quiet "$oc_pin_container" || return 1
  fi
  oc_local_remove_tree "$slot" && oc_local_remove_tree "$work"
}

oc_update_cleanup() {
  if [[ -n $candidate && ( -e $stage/container.pending || -L $stage/container.pending ) ]]; then
    oc_update_read_state "$oc_local_root" || return 1
    if (( oc_update_highest < ${candidate#r} )); then
      oc_update_discard "$stage" "$candidate" ||
        oc_local_err "Se conservó la preparación de $candidate para verificar su recuperación."
      return
    fi
  fi
  oc_local_remove_tree "$stage"
}

# Recover a killed attempt only under the version lock, with its own private
# marker and, if the prepared directory was already moved, its matching ID.
oc_update_recover() {
  local revision=$1 current_stage=$2 work marker line
  for work in "$oc_local_root"/.github-update.*; do
    [[ $work != "$current_stage" && -d $work && ! -L $work ]] || continue
    marker=$work/container.pending
    [[ -f $marker && ! -L $marker ]] &&
      IFS= read -r line < "$marker" && [[ $line == "container=oc-termux-$revision" ]] || continue
    oc_update_discard "$work" "$revision" || {
      oc_local_err "Se encontró una preparación de $revision cuya propiedad no se pudo verificar."
      return 5
    }
  done
}

oc_update_provision() (
  local source_dir=$1 build=$2 container=$3
  # The caller has already verified the signed tag and extracted only the needed files.
  source "$source_dir/install/local.sh" || return 14
  oc_local_pins
  oc_local_gate || return $?
  if [[ ! ${oc_free_kib-} =~ ^[0-9]+$ ]] || (( oc_free_kib < oc_pin_free_kib )); then
    oc_local_err "Se necesitan $oc_pin_free_kib KiB libres junto a la versión actual."
    return 4
  fi
  oc_local_ensure_proot || return $?
  oc_local_check_proot_distro || return $?
  oc_pin_container=$container
  if oc_local_container_exists; then
    oc_local_err "Ya existe el contenedor $container. La versión activa sigue disponible."
    return 5
  fi
  oc_local_staging=$build/work
  oc_local_app=$build/slot/app
  oc_local_receipt=$build/slot/local.receipt
  mkdir -m 700 -- "$oc_local_staging" "$build/slot" || return 16
  (umask 077
    printf 'container=%s\nimage=sha256:%s\n' "$container" "${oc_pin_image##*@sha256:}" > "$build/container.pending" &&
      printf '%s\n' "${build##*/}" > "$build/slot/created-by"
  ) || return 16
  oc_local_steps || return $?
  oc_local_write_app || return 16
  oc_local_write_receipt || return 16
)

oc_update_confirm() {
  local answer
  if [[ ! -t 0 ]]; then oc_local_err 'Abre una sesión de Termux para confirmar la actualización.'; return 7; fi
  read -r -p '¿Aplicar la actualización? [s/N] ' answer || return 7
  [[ $answer == [sSyY] ]] || return 7
}

oc_update_apply() (
  local stage candidate= old
  oc_update_preflight || return $?
  old=$oc_update_current
  oc_local_use_release "$old" && oc_local_read_receipt || return 4
  stage=$(mktemp -d -- "$oc_local_root/.github-update.XXXXXXXX") || return 16
  trap oc_update_cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
  oc_github_prepare "$stage" "$oc_local_root/github-signing-key" "$oc_update_highest" || return $?
  if [[ $oc_github_sequence == "$oc_update_highest" ]]; then
    oc_local_say 'No hay una revisión firmada posterior.'
    return 0
  fi
  [[ $oc_github_sequence =~ ^[1-9][0-9]{0,8}$ ]] && (( oc_github_sequence > oc_update_highest )) || return 11
  candidate=r$oc_github_sequence
  if [[ ! -e $oc_local_root/releases && ! -L $oc_local_root/releases ]]; then
    mkdir -m 700 -- "$oc_local_root/releases" || return 16
  fi
  oc_workspace_directory "$oc_local_root/releases" "$oc_prefix/bin/stat" || return 5
  oc_update_recover "$candidate" "$stage" || return $?
  if [[ -e $oc_local_root/releases/$candidate || -L $oc_local_root/releases/$candidate ]]; then
    oc_local_err "La revisión $candidate ya ocupa un directorio. La versión activa sigue disponible."
    return 5
  fi
  oc_local_say "Revisión termuxoc-$candidate verificada. Se probará en un contenedor aparte."
  oc_update_confirm || return $?
  oc_update_provision "$stage/source" "$stage" "oc-termux-$candidate" || return $?
  mv -T -- "$stage/slot" "$oc_local_root/releases/$candidate" || return 16
  oc_update_write_state "$candidate" "$old" "$oc_github_sequence" || return 16
  oc_local_say "Actualizado a termuxoc-$candidate. Volver: oc-termux rollback"
)

oc_update_rollback() (
  local target stage
  oc_update_preflight || return $?
  target=$oc_update_previous
  if [[ $target == none ]]; then oc_local_err 'No hay una versión anterior para restaurar.'; return 4; fi
  oc_local_use_release "$target" && oc_local_read_receipt || return 4
  stage=$(mktemp -d -- "$oc_local_root/.github-rollback.XXXXXXXX") || return 16
  trap 'oc_local_remove_tree "$stage"' EXIT
  oc_local_staging=$stage
  oc_local_smoke "$oc_receipt_tag" || return $?
  oc_update_write_state "$target" none "$oc_update_highest" || return 16
  oc_local_say "Restaurada la versión $target."
)
