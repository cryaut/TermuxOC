#!/usr/bin/env bash

# Staging and signature verification belong to the caller. This module owns
# only the local pointer and serializes changes to it.
#
# Contract of oc_registry_transition ROOT ACTION CANDIDATE VERIFY EXPECTED_ACTIVE EXPECTED_PREVIOUS:
# the caller decided using the pointer state (EXPECTED_ACTIVE, EXPECTED_PREVIOUS; "null" for none)
# it read earlier. Under the exclusive lock the pointer is read again and, if it differs, the
# attempt is rejected with ERR_STALE before anything is verified or written.
oc_registry_private_dir() {
  local entry=$1
  [[ -d $entry && ! -L $entry && $(stat -c '%u:%a' -- "$entry" 2>/dev/null) == "$EUID:700" ]]
}

oc_registry_read() {
  local file=$1/current.json fd opened status=0
  oc_active=null
  oc_previous=null
  [[ ! -e $file && ! -L $file ]] && return 0
  [[ -f $file && ! -L $file ]] || return 1
  exec {fd}<"$file" || return 1
  opened=/proc/$BASHPID/fd/$fd
  oc_registry_read_open "$fd" "$opened" || status=$?
  exec {fd}<&-
  return "$status"
}

oc_registry_read_open() {
  local fd=$1 opened=$2 info size record
  local slot='[0-9a-f]{16}-[A-Za-z0-9]{8}'
  local syntax='^\{"schema":1,"active":(null|"'"$slot"'"),"previous":(null|"'"$slot"'")\}$'
  [[ -f $opened ]] || return 1
  info=$(stat -Lc '%u:%a:%s' -- "$opened" 2>/dev/null) || return 1
  [[ $info == "$EUID:600:"* ]] || return 1
  size=${info##*:}
  [[ $size =~ ^[0-9]{1,3}$ ]] && (( size <= 128 )) || return 1
  IFS= read -r -N "$size" -u "$fd" record || return 1
  [[ $record == *$'\n' ]] || return 1
  record=${record%$'\n'}
  [[ $record =~ $syntax ]] || return 1
  oc_active=${BASH_REMATCH[1]//\"/}
  oc_previous=${BASH_REMATCH[2]//\"/}
  [[ $oc_active == null || $oc_active != "$oc_previous" ]]
}

oc_registry_write() {
  local root=$1 active=$2 previous=$3 temporary
  [[ $active == null ]] || active=\"$active\"
  [[ $previous == null ]] || previous=\"$previous\"
  temporary=$(mktemp "$root/.current.XXXXXXXX") || return 1
  if ! printf '{"schema":1,"active":%s,"previous":%s}\n' "$active" "$previous" > "$temporary" ||
    ! sync -- "$temporary" ||
    ! mv -fT -- "$temporary" "$root/current.json"; then
    rm -f -- "$temporary"
    return 1
  fi
  sync -- "$root" || return 2
}

oc_registry_transition() (
  local root=$1 action=$2 candidate=$3 verify_slot=$4 expected_active=${5-} expected_previous=${6-} lock status
  local slot_pattern_body='[0-9a-f]{16}-[A-Za-z0-9]{8}'
  local slot_pattern=^$slot_pattern_body\$
  if ! oc_registry_private_dir "$root" || ! oc_registry_private_dir "$root/slots" ||
    [[ -L $root/lock || ( -e $root/lock && ! -f $root/lock ) ]]; then
    printf '%s\n' ERR_OWNERSHIP
    return 1
  fi
  umask 077
  exec {lock}<>"$root/lock" || { printf '%s\n' ERR_JOURNAL; return 1; }
  if ! flock -xn "$lock"; then printf '%s\n' ERR_BUSY; return 1; fi
  if ! oc_registry_read "$root"; then printf '%s\n' ERR_OWNERSHIP; return 1; fi
  if [[ $# -ne 6 || ! $expected_active =~ ^(null|$slot_pattern_body)$ || ! $expected_previous =~ ^(null|$slot_pattern_body)$ ]]; then
    printf '%s\n' ERR_ACTION
    return 1
  fi
  if [[ $oc_active != "$expected_active" || $oc_previous != "$expected_previous" ]]; then
    printf '%s\n' ERR_STALE
    return 1
  fi

  case $action in
    install|update)
      if [[ $action == update && $oc_active == null ]]; then printf '%s\n' ERR_NO_SLOT; return 1; fi
      if [[ $candidate == "$oc_active" && $candidate != null ]]; then printf '%s\n' NOOP; return 0; fi
      ;;
    rollback)
      candidate=$oc_previous
      if [[ $oc_active == null || $candidate == null ]]; then printf '%s\n' ERR_NO_SLOT; return 1; fi
      ;;
    uninstall)
      if [[ $oc_active == null ]]; then printf '%s\n' NOOP; return 0; fi
      candidate=null
      ;;
    *) printf '%s\n' ERR_ACTION; return 1 ;;
  esac

  if [[ $action != uninstall ]] && {
    [[ ! $candidate =~ $slot_pattern ]] || ! oc_registry_private_dir "$root/slots/$candidate" ||
      ! "$verify_slot" "$root/slots/$candidate" >&2;
  }; then
    printf '%s\n' ERR_INTEGRITY
    return 1
  fi

  status=0
  oc_registry_write "$root" "$candidate" "$oc_active" || status=$?
  case $status in
    0) printf '%s\n' OK ;;
    2) printf '%s\n' COMMITTED_RECOVER ;;
    *) printf '%s\n' ERR_JOURNAL; return 1 ;;
  esac
)
