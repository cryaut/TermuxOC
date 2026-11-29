#!/usr/bin/env bash
# Test the update transaction with a simulated Termux and a signed-source result.
set -euo pipefail

repo=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
scratch=$(CDPATH= cd -- "${TMPDIR:-/tmp}" && pwd -P)
fixture=$(mktemp -d -- "$scratch/termuxoc-github-test.XXXXXXXX")
[[ $fixture == "$scratch"/termuxoc-github-test.* && -d $fixture && ! -L $fixture ]]
trap 'rm -rf -- "$fixture"' EXIT

source "$repo/launcher/workspace.sh"
source "$repo/install/local.sh"
source "$repo/install/github-update.sh"

oc_home=$fixture/home
oc_prefix=$fixture/prefix
oc_profile=OK
oc_free_kib=10000000
oc_local_paths
export MOCK_CONTAINERS=$fixture/containers MOCK_LOG=$fixture/proot.log
mkdir -p -- "$oc_local_app/launcher" "$oc_prefix/bin" "$MOCK_CONTAINERS/oc-termux"
printf 'tag=v2.4.2\ncontainer=oc-termux\n' > "$oc_local_receipt"
printf 'printf "base %%s\\n" "$*"\n' > "$oc_local_app/launcher/oc-termux"
printf 'clave de prueba\n' > "$oc_local_root/github-signing-key"

# The synthetic stat provides Unix modes on Windows too. The flock stub rejects
# unexpected flags and can simulate a held transaction lock.
cat > "$oc_prefix/bin/stat" <<'SH'
#!/usr/bin/env bash
[[ $1 == -c && $2 == '%u:%a:%d:%i' && $3 == -- && -d $4 ]] || exit 1
printf '%s:700:1:1\n' "$EUID"
SH
cat > "$oc_prefix/bin/flock" <<'SH'
#!/usr/bin/env bash
[[ $1 == -xn && $2 =~ ^[0-9]+$ && ${MOCK_BUSY:-0} != 1 ]]
SH
cat > "$oc_prefix/bin/proot-distro" <<'SH'
#!/usr/bin/env bash
case "$*" in
    'list --quiet') ls -1 -- "$MOCK_CONTAINERS" ;;
    'remove --quiet oc-termux-r'[1-9]*)
        printf 'remove %s\n' "$3" >> "$MOCK_LOG"
        rmdir -- "$MOCK_CONTAINERS/$3"
        ;;
    *) exit 1 ;;
esac
SH
chmod +x -- "$oc_prefix/bin/stat" "$oc_prefix/bin/flock" "$oc_prefix/bin/proot-distro"

if ! mkdir -m 700 -- "$fixture/probe" 2>/dev/null; then
  real_mkdir=$(command -v mkdir)
  mkdir() {
    if [[ $1 == -m ]]; then shift 2; fi
    "$real_mkdir" "$@"
  }
fi

tests=0
expect() {
  local expected=$1 rc=0
  shift
  "$@" > "$fixture/out" 2>&1 || rc=$?
  if [[ $rc != "$expected" ]]; then
    cat "$fixture/out" >&2
    printf 'Código %s, se esperaba %s (%s)\n' "$rc" "$expected" "$*" >&2
    exit 1
  fi
  tests=$((tests + 1))
}

assert_state() {
  oc_update_read_state "$oc_local_root" || return 1
  [[ $oc_update_current == "$1" && $oc_update_previous == "$2" && $oc_update_highest == "$3" ]]
}

assert_dispatch() {
  local out
  out=$( (oc_update_dispatch "$oc_local_root" doctor --json) ) || return 1
  [[ $out == "$1 doctor --json" ]]
}

assert_receipt() (
  oc_local_repo=$1
  oc_local_load_receipt && [[ $oc_pin_container == "$2" && $oc_receipt_tag == v2.4.2 ]]
)

assert_no_staging() {
  ! compgen -G "$oc_local_root/.github-update.*" &&
    ! compgen -G "$oc_local_root/.github-rollback.*" &&
    ! compgen -G "$oc_local_root/.github-active.*"
}

expect 0 assert_state base none 0
expect 0 assert_dispatch base
for state in 'base base 0' 'r05 none 5' 'r5 base 4' 'base r5 4' \
    'r5 ../../../app 5' 'base none -1' 'base none 1000000000'; do
  printf '%s\n' "$state" > "$oc_local_root/github-active"
  expect 1 oc_update_read_state "$oc_local_root"
done
expect 4 oc_update_apply
rm -- "$oc_local_root/github-active"
expect 7 oc_update_confirm < /dev/null
MOCK_BUSY=1 expect 8 oc_update_trust ignored ignored

oc_github_prepare() {
  local stage=$1 pin=$2 highest=$3
  [[ $pin == "$oc_local_root/github-signing-key" && -s $pin && $highest == "$mock_highest" ]] || return 99
  if [[ $mock_source_error != 0 ]]; then return "$mock_source_error"; fi
  oc_github_sequence=$mock_sequence
  mkdir -p -- "$stage/source/install"
  cat > "$stage/source/install/local.sh" <<'SH'
oc_local_ensure_proot() { return 0; }
oc_local_check_proot_distro() { return 0; }
oc_local_steps() {
  mkdir -- "$MOCK_CONTAINERS/$oc_pin_container" || return 99
  return "$mock_provision_error"
}
oc_local_write_app() {
  mkdir -p -- "$oc_local_app/launcher" || return 99
  printf 'printf "candidate %%s\\n" "$*"\n' > "$oc_local_app/launcher/oc-termux"
}
SH
}

oc_update_confirm() { return "$mock_consent"; }
oc_local_smoke() {
  [[ $oc_pin_container == oc-termux && $1 == v2.4.2 ]] || return 99
  return "$mock_rollback_error"
}

mock_source_error=11 mock_sequence=4 mock_highest=0 mock_consent=0 mock_provision_error=0
expect 11 oc_update_apply
expect 0 assert_state base none 0
expect 0 assert_no_staging

mock_source_error=0 mock_consent=7
expect 7 oc_update_apply
expect 0 assert_state base none 0
expect 0 test ! -e "$MOCK_CONTAINERS/oc-termux-r4"
expect 0 assert_no_staging

mock_consent=0 mock_provision_error=15
expect 15 oc_update_apply
expect 0 assert_state base none 0
expect 0 assert_dispatch base
expect 0 grep -Fxq 'remove oc-termux-r4' "$MOCK_LOG"
expect 0 test ! -e "$MOCK_CONTAINERS/oc-termux-r4"
expect 0 test ! -e "$oc_local_root/releases/r4"
expect 0 assert_no_staging

mock_provision_error=0
mkdir -- "$MOCK_CONTAINERS/oc-termux-r4"
mkdir -- "$oc_local_root/releases/r4"
expect 5 oc_update_apply
expect 0 assert_state base none 0
expect 0 test -d "$MOCK_CONTAINERS/oc-termux-r4"
expect 0 test -d "$oc_local_root/releases/r4"

# Simulate a process killed after building and moving its candidate, before
# writing github-active. The installer only removes slots bearing its marker.
orphan=$oc_local_root/.github-update.killed
mkdir -- "$orphan"
oc_local_pins
printf 'container=oc-termux-r4\nimage=%s\n' "${oc_pin_image##*@}" > "$orphan/container.pending"
printf '%s\n' "${orphan##*/}" > "$oc_local_root/releases/r4/created-by"
expect 0 oc_update_apply
expect 0 assert_state r4 base 4
expect 0 assert_dispatch candidate
expect 0 assert_receipt "$oc_local_root/releases/r4/app" oc-termux-r4
expect 0 assert_receipt "$oc_local_root/app" oc-termux
expect 0 test -d "$MOCK_CONTAINERS/oc-termux"
expect 0 test -d "$MOCK_CONTAINERS/oc-termux-r4"
expect 0 assert_no_staging

mock_rollback_error=15
expect 15 oc_update_rollback
expect 0 assert_state r4 base 4
expect 0 assert_dispatch candidate
expect 0 assert_no_staging

mock_rollback_error=0
expect 0 oc_update_rollback
expect 0 assert_state base none 4
expect 0 assert_dispatch base
expect 0 assert_receipt "$oc_local_root/app" oc-termux
expect 0 assert_no_staging

mock_highest=4 mock_sequence=3
expect 11 oc_update_apply
expect 0 assert_state base none 4
mock_sequence=4
expect 0 oc_update_apply
expect 0 assert_state base none 4
expect 0 assert_no_staging

printf 'Actualización por GitHub: %s comprobaciones correctas.\n' "$tests"
