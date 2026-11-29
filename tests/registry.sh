#!/usr/bin/env bash
set -euo pipefail
umask 077

source "${1:-install/registry.sh}"
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
mkdir -m 700 "$root/slots"
a=aaaaaaaaaaaaaaaa-00000001
b=bbbbbbbbbbbbbbbb-00000002
mkdir -m 700 "$root/slots/$a" "$root/slots/$b"
printf '%s\n' project > "$root/project.txt"
for id in "$a" "$b"; do printf '%s\n' healthy > "$root/slots/$id/status"; done

healthy() { [[ $(<"$1/status") == healthy ]]; }
assert_transition() {
  local expected=$1 operation=$2 candidate=${3-} actual
  # The decision state is read just before the call, as the lifecycle does.
  oc_registry_read "$root" 2>/dev/null || { oc_active=null; oc_previous=null; }
  actual=$(oc_registry_transition "$root" "$operation" "$candidate" healthy "$oc_active" "$oc_previous") || true
  if [[ $actual != "$expected" ]]; then
    printf 'expected=%s observed=%s\n' "$expected" "$actual" >&2
    return 1
  fi
  printf '%s=%s\n' "$operation" "$actual"
}

assert_transition ERR_NO_SLOT update "$a"
assert_transition OK install "$a"
assert_transition NOOP install "$a"
assert_transition OK update "$b"
printf '%s\n' stale > "$root/slots/$a/status"
assert_transition ERR_INTEGRITY rollback
oc_registry_read "$root"
[[ $oc_active == "$b" && $oc_previous == "$a" ]]
printf '%s\n' healthy > "$root/slots/$a/status"
assert_transition OK rollback

# Stale decision: the pointer moved after it was read. Rejected without touching the pointer.
# Deterministic: the stale state is passed explicitly, no timing involved.
stale() {
  local expected=$1 operation=$2 candidate=$3 seen_active=$4 seen_previous=$5 actual
  actual=$(oc_registry_transition "$root" "$operation" "$candidate" healthy "$seen_active" "$seen_previous") || true
  [[ $actual == "$expected" ]] || { printf "stale expected=%s observed=%s\n" "$expected" "$actual" >&2; return 1; }
  printf "stale-%s=%s\n" "$operation" "$actual"
}
before=$(<"$root/current.json")
for op in install update rollback uninstall; do
  stale ERR_STALE "$op" "$b" "$a" null         # decided when a was active
  stale ERR_STALE "$op" "$b" null null         # decided before anything was installed
  stale ERR_STALE "$op" "$b" "$b" "$a"         # decided before the rollback
  [[ $(<"$root/current.json") == "$before" ]]
done
oc_registry_read "$root"
[[ $oc_active == "$a" && $oc_previous == "$b" ]]   # active slot preserved
stale ERR_ACTION update "$b" "$a" ""                # missing identity is never accepted
[[ $(oc_registry_transition "$root" update "$b" healthy) == ERR_ACTION ]]
stale ERR_ACTION update "$b" "$a" "not-a-slot"
[[ $(<"$root/current.json") == "$before" ]]

exec {test_lock}<>"$root/lock"
flock -xn "$test_lock"
assert_transition ERR_BUSY uninstall
exec {test_lock}>&-
assert_transition OK uninstall
oc_registry_read "$root"
[[ $oc_active == null && $oc_previous == "$a" && $(<"$root/project.txt") == project ]]
[[ -d $root/slots/$a && -d $root/slots/$b ]]

# Replace the path once the reader has opened it, before stat reads metadata.
(
  stat() {
    if [[ $1 == -Lc ]]; then oc_registry_write "$root" "$b" "$a" || return 1; fi
    command stat "$@"
  }
  oc_registry_read "$root"
  [[ $oc_active == null && $oc_previous == "$a" ]]
)
oc_registry_read "$root"
[[ $oc_active == "$b" && $oc_previous == "$a" ]]
printf '%s\n' 'snapshot=OK'

printf '{}\n' > "$root/current.json"
assert_transition ERR_OWNERSHIP install "$b"
[[ $(<"$root/current.json") == '{}' ]]
