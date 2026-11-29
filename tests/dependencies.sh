#!/usr/bin/env bash
set -euo pipefail
source install/dependencies.sh

assert_plan() {
  local expected=$1 plan=$2 result
  result=$(oc_apt_plan_status <<< "$plan") || true
  [[ $result == "$expected" ]] || { printf 'wanted=%s actual=%s\n' "$expected" "$result" >&2; return 1; }
}

assert_plan OK $'0 upgraded, 1 newly installed, 0 to remove and 73 not upgraded.\nInst proot (5.1.107 termux [aarch64])\nConf proot (5.1.107 termux [aarch64])'
assert_plan OK '0 upgraded, 0 newly installed, 0 to remove and 73 not upgraded.'
assert_plan ERR_APT_CHANGES '1 upgraded, 13 newly installed, 0 to remove and 73 not upgraded.'
assert_plan ERR_APT_CHANGES $'0 upgraded, 0 newly installed, 0 to remove and 73 not upgraded.\nConf ncurses (6.5 termux [aarch64])'
assert_plan ERR_APT_CHANGES $'0 upgraded, 0 newly installed, 0 to remove and 73 not upgraded.\nInst ncurses [6.4] (6.5 termux [aarch64])'
assert_plan ERR_APT_CHANGES '0 upgraded, 0 newly installed, 1 to remove and 73 not upgraded.'
assert_plan ERR_APT_PLAN $'0 upgraded, 2 newly installed, 0 to remove and 73 not upgraded.\nInst proot (5.1.107 termux [aarch64])'
assert_plan ERR_APT_PLAN 'Reading package lists...'

if [[ $# == 1 ]]; then
  observed=$(oc_apt_plan_status < "$1") || true
  [[ $observed == ERR_APT_CHANGES ]]
  printf 'captured_plan=%s\n' "$observed"
fi
printf '%s\n' 'PASS: 8 casos del plan APT'
