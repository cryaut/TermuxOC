#!/usr/bin/env bash

# Receives stdout from a successful, local apt-get -s with LC_ALL=C.
oc_apt_plan_status() {
  local line summary=0 expected=0 planned=0
  local summary_pattern='^([0-9]+) upgraded, ([0-9]+) newly installed, ([0-9]+) to remove and [0-9]+ not upgraded\.$'
  local install_pattern='^Inst ([a-z0-9][a-z0-9+.:-]*) \('
  local configure_pattern='^Conf ([a-z0-9][a-z0-9+.:-]*) \('
  local -A new_packages=()
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    case $line in
      'Remv '*|'Purg '*|'The following packages will be upgraded:'|*'not fully installed or removed.'*)
        printf '%s\n' ERR_APT_CHANGES
        return 1
        ;;
      'E:'*) printf '%s\n' ERR_APT_PLAN; return 1 ;;
    esac
    if [[ $line =~ $summary_pattern ]]; then
      if [[ ${BASH_REMATCH[1]} != 0 || ${BASH_REMATCH[3]} != 0 ]]; then
        printf '%s\n' ERR_APT_CHANGES
        return 1
      fi
      expected=${BASH_REMATCH[2]}
      summary=$((summary + 1))
    elif [[ $line =~ $install_pattern ]]; then
      local name=${BASH_REMATCH[1]}
      if [[ -n ${new_packages[$name]+entry} ]]; then printf '%s\n' ERR_APT_PLAN; return 1; fi
      new_packages[$name]=1
      planned=$((planned + 1))
    elif [[ $line == 'Inst '* ]]; then
      printf '%s\n' ERR_APT_CHANGES
      return 1
    elif [[ $line =~ $configure_pattern ]]; then
      if [[ -z ${new_packages[${BASH_REMATCH[1]}]+entry} ]]; then
        printf '%s\n' ERR_APT_CHANGES
        return 1
      fi
    elif [[ $line == 'Conf '* ]]; then
      printf '%s\n' ERR_APT_PLAN
      return 1
    fi
  done
  if [[ $summary != 1 || $planned != "$expected" ]]; then printf '%s\n' ERR_APT_PLAN; return 1; fi
  printf '%s\n' OK
}
