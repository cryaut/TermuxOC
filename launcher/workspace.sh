#!/usr/bin/env bash

oc_workspace_component() {
  case $1 in
    ''|.|..|.ssh|.gnupg|.config|.local|.git|.env|storage) return 1 ;;
    *) return 0 ;;
  esac
}

oc_workspace_directory() {
  local entry=$1 stat_tool=$2 owner mode
  if [[ -L $entry ]]; then oc_workspace_reason=ERR_LINK; return 1; fi
  if [[ ! -d $entry ]]; then oc_workspace_reason=ERR_TYPE; return 1; fi
  if ! IFS=: read -r owner mode oc_workspace_dir_identity < <("$stat_tool" -c '%u:%a:%d:%i' -- "$entry" 2>/dev/null); then
    oc_workspace_reason=ERR_CHANGED
    return 1
  fi
  if [[ $owner != "$EUID" || ! $mode =~ ^[0-7]{3,4}$ ]] || (( (8#$mode & 0022) != 0 )); then
    oc_workspace_reason=ERR_ROOT
    return 1
  fi
}

# The caller supplies the canonical private Termux home and its stat binary.
oc_workspace_snapshot() {
  local path=$1 home=$2 stat_tool=$3
  local root="$home/projects" relative component entry
  local -a components=()
  oc_workspace_reason=ERR_PATH
  oc_workspace_identity=

  if [[ -n ${HOME-} && $path == "$HOME/projects/"* && $HOME != "$home" ]]; then
    path=$root/${path#"$HOME/projects/"}
  fi
  if [[ $path != "$root/"* || $path == *:* || $path == *\\* || $path =~ [[:cntrl:]] ]]; then
    return 1
  fi
  relative=${path#"$root/"}
  if [[ -z $relative || $relative == /* || $relative == */ || $relative == *//* ]]; then
    return 1
  fi
  IFS=/ read -r -a components <<< "$relative"
  for component in "${components[@]}"; do
    oc_workspace_component "$component" || return 1
  done

  entry=$home
  for component in projects "${components[@]}"; do
    entry=$entry/$component
    oc_workspace_directory "$entry" "$stat_tool" || return 1
    oc_workspace_identity+="$oc_workspace_dir_identity/"
  done
  oc_workspace_path=$path
  oc_workspace_reason=OK
}

oc_workspace_create() {
  local name=$1 home=$2 stat_tool=$3 root="$2/projects" root_identity project_mode
  local path="$root/$name"
  oc_workspace_reason=ERR_PATH
  if [[ $name == */* || $name == *:* || $name == *\\* || $name =~ [[:cntrl:]] ]] ||
      ! oc_workspace_component "$name"; then
    return 1
  fi

  oc_workspace_directory "$home" "$stat_tool" || return 1
  if [[ ! -e $root && ! -L $root ]]; then
    mkdir -m 0700 -- "$root" 2>/dev/null || [[ -d $root ]] || { oc_workspace_reason=ERR_CREATE; return 1; }
  fi
  oc_workspace_directory "$root" "$stat_tool" || return 1
  root_identity=$oc_workspace_dir_identity
  if [[ ! -e $path && ! -L $path ]]; then
    mkdir -m 0700 -- "$path" 2>/dev/null || [[ -d $path ]] || { oc_workspace_reason=ERR_CREATE; return 1; }
  fi
  oc_workspace_snapshot "$path" "$home" "$stat_tool" || return 1
  if [[ $oc_workspace_identity != "$root_identity/"* ]]; then
    oc_workspace_reason=ERR_CHANGED
    return 1
  fi
  project_mode=$("$stat_tool" -c '%a' -- "$path" 2>/dev/null) || project_mode=
  if [[ $project_mode != 700 ]]; then oc_workspace_reason=ERR_ROOT; return 1; fi
}

oc_workspace_revalidate() {
  local expected=$4
  if ! oc_workspace_snapshot "$1" "$2" "$3" || [[ $oc_workspace_identity != "$expected" ]]; then
    oc_workspace_reason=ERR_CHANGED
    return 1
  fi
}
