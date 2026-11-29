#!/usr/bin/env bash
# Fetch an annotated release tag and export only the installer files it signs.

oc_github_remote() {
  printf '%s\n' 'https://github.com/cryaut/TermuxOC.git'
}

oc_github_read_key() {
  local file=$1 size line extra
  [[ -f $file && ! -L $file ]] || return 1
  size=$("$oc_prefix/bin/stat" -c '%s' -- "$file") || return 1
  [[ $size =~ ^[1-9][0-9]{0,2}$ ]] || return 1
  {
    IFS= read -r line || [[ -n $line ]] || return 1
    if IFS= read -r extra || [[ -n $extra ]]; then return 1; fi
  } < "$file"
  [[ $line =~ ^ssh-ed25519[[:blank:]]+(AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43})([[:blank:]]+.*)?$ ]] || return 1
  printf 'ssh-ed25519 %s\n' "${BASH_REMATCH[1]}"
}

# The fingerprint is obtained independently of the repository used for updates.
oc_github_configure() (
  local key=$1 expected=$2 pin normalized candidate output bits fingerprint rest
  oc_local_paths
  pin=$oc_local_root/github-signing-key
  if ! oc_workspace_directory "$oc_local_root" "$oc_prefix/bin/stat" ||
     [[ ! $expected =~ ^SHA256:[A-Za-z0-9+/]{43}$ ]]; then
    oc_local_err 'Directorio de instalación o huella SSH inválidos.'
    return 4
  fi
  normalized=$(oc_github_read_key "$key") || {
    oc_local_err 'Se requiere una clave pública SSH Ed25519.'
    return 4
  }
  if [[ ! -x $oc_prefix/bin/ssh-keygen ]]; then
    oc_local_err 'Falta ssh-keygen. Instala OpenSSH en Termux con pkg install openssh.'
    return 4
  fi
  umask 077
  candidate=$("$oc_prefix/bin/mktemp" -- "$oc_local_root/.github-key.XXXXXXXX") || return 4
  trap '"$oc_prefix/bin/rm" -f -- "$candidate"' EXIT
  printf '%s\n' "$normalized" > "$candidate" || return 4
  output=$("$oc_prefix/bin/ssh-keygen" -l -E sha256 -f "$candidate" 2>/dev/null) || return 4
  read -r bits fingerprint rest <<< "$output"
  if [[ $bits != 256 || $fingerprint != "$expected" ]]; then
    oc_local_err 'La huella de la clave pública no coincide.'
    return 4
  fi
  # Publish without replacing a previously enrolled key, including during concurrent enrollment.
  if ! "$oc_prefix/bin/ln" -T -- "$candidate" "$pin" 2>/dev/null &&
     { [[ ! -f $pin || -L $pin ]] || ! "$oc_prefix/bin/cmp" -s -- "$candidate" "$pin"; }; then
    oc_local_err 'La clave de actualización ya está fijada o no se pudo guardar.'
    return 4
  fi
  printf '%s\n' 'Clave de actualización verificada.'
)

oc_github_read_token() (
  set +x
  local file=$1 size value extra
  [[ -f $file && ! -L $file ]] || return 1
  size=$("$oc_prefix/bin/stat" -c '%s' -- "$file") || return 1
  [[ $size =~ ^[1-9][0-9]{0,2}$ ]] || return 1
  {
    IFS= read -r value || [[ -n $value ]] || return 1
    if IFS= read -r extra || [[ -n $extra ]]; then return 1; fi
  } < "$file"
  [[ $value =~ ^github_pat_[A-Za-z0-9_]{20,240}$ ]] || return 1
  printf '%s\n' "$value"
)

oc_github_set_token() (
  set +x
  local input=$1 token candidate
  oc_local_paths
  token=$oc_local_root/github-token
  oc_workspace_directory "$oc_local_root" "$oc_prefix/bin/stat" || return 4
  if [[ -L $token || ( -e $token && ! -f $token ) ]]; then
    oc_local_err 'Ubicación de credenciales inválida.'
    return 4
  fi
  umask 077
  candidate=$("$oc_prefix/bin/mktemp" -- "$oc_local_root/.github-token.XXXXXXXX") || return 4
  trap '"$oc_prefix/bin/rm" -f -- "$candidate"' EXIT
  if ! oc_github_read_token "$input" > "$candidate"; then
    oc_local_err 'El archivo debe contener un token de GitHub de permisos detallados.'
    return 4
  fi
  "$oc_prefix/bin/mv" -fT -- "$candidate" "$token" || return 4
  printf '%s\n' 'Credencial de descarga guardada.'
)

oc_github_write_askpass() {
  local destination=$1
  {
    printf '#!%s/bin/bash\n' "$oc_prefix"
    "$oc_prefix/bin/cat" <<'ASKPASS'
case ${1-} in
  "Username for 'https://github.com': ") printf '%s\n' 'cryaut' ;;
  "Password for 'https://cryaut@github.com': ")
    IFS= read -r token < "$TERMUXOC_GITHUB_TOKEN_FILE" || exit 1
    printf '%s\n' "$token"
    ;;
  *) exit 1 ;;
esac
ASKPASS
  } > "$destination" || return 1
  "$oc_prefix/bin/chmod" 0700 -- "$destination"
}

oc_github_git() (
  umask 077
  ulimit -f "$1" || return 1
  shift
  local -a credential_env=()
  if [[ -n $oc_github_askpass && ( $1 == ls-remote || $1 == fetch ) ]]; then
    credential_env=("GIT_ASKPASS=$oc_github_askpass" "TERMUXOC_GITHUB_TOKEN_FILE=$oc_github_token")
  fi
  # Ignore Git configuration, credentials, external filters and hooks from the handset.
  exec "$oc_prefix/bin/timeout" -k 3s 120s "$oc_prefix/bin/env" -i \
    "PATH=$oc_prefix/bin:/system/bin" "HOME=$oc_github_home" "TMPDIR=$oc_github_home" \
    LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ATTR_NOSYSTEM=1 \
    GIT_TERMINAL_PROMPT=0 "${credential_env[@]}" "$oc_prefix/bin/git" -C "$oc_github_gitdir" \
    -c protocol.allow=never -c protocol.https.allow=always \
    -c http.followRedirects=false -c http.sslVerify=true -c credential.helper= \
    -c credential.useHttpPath=false -c credential.https://github.com.username=cryaut \
    -c core.hooksPath=/dev/null -c transfer.fsckObjects=true \
    -c gpg.format=ssh -c gpg.minTrustLevel=fully \
    -c gpg.openpgp.program=/dev/null -c gpg.x509.program=/dev/null \
    -c "gpg.ssh.program=$oc_prefix/bin/ssh-keygen" \
    -c "gpg.ssh.allowedSignersFile=$oc_github_signers" \
    "$@"
)

oc_github_extract() {
  local commit=$1 destination=$2 mode type blob bytes path listing
  local -a files=(
    install.sh install/platform.sh install/dependencies.sh install/local.sh
    install/github-source.sh install/github-update.sh launcher/oc-termux launcher/workspace.sh
    guest/lab-entrypoint.sh guest/supervised-env.sh guest/supervised-config.json
    guest/provision.sh guest/environment.md guest/pkg-helper.sh guest/preview.py
  )
  local -A expected=() objects=()
  for path in "${files[@]}"; do expected[$path]=1; done
  listing=$(oc_github_git 256 ls-tree -rl --full-tree "$commit" -- "${files[@]}") || return 1
  while read -r mode type blob bytes path; do
    [[ $mode == 100644 || $mode == 100755 ]] || return 1
    [[ $type == blob && $blob =~ ^[a-f0-9]{40}$ && $bytes =~ ^[1-9][0-9]{0,5}$ ]] || return 1
    (( bytes <= 131072 )) || return 1
    [[ $path =~ ^[A-Za-z0-9./_-]+$ && ${expected[$path]-} == 1 && ! ${objects[$path]-} ]] || return 1
    objects[$path]=$blob
  done <<< "$listing"
  "$oc_prefix/bin/mkdir" -m 700 -- "$destination" || return 1
  for path in "${files[@]}"; do
    [[ -n ${objects[$path]-} ]] || return 1
    if [[ $path == */* ]]; then
      "$oc_prefix/bin/mkdir" -p -m 700 -- "$destination/${path%/*}" || return 1
    fi
    (umask 077; oc_github_git 256 cat-file blob "${objects[$path]}" > "$destination/$path") || return 1
  done
}

# Caller owns the private stage. Output is $stage/source and oc_github_sequence.
# Success with the same sequence means no update is available.
oc_github_prepare() {
  local stage=$1 trust=$2 current=$3 remote normalized tool
  local oc_github_home=$stage/home oc_github_gitdir=$stage/repo.git oc_github_signers=$stage/allowed-signers
  local oc_github_token=${trust%/*}/github-token oc_github_askpass=
  local object ref candidate sequence=0 selected= selected_object= actual size first second third commit
  oc_github_sequence=
  [[ $current =~ ^(0|[1-9][0-9]{0,8})$ ]] || return 4
  normalized=$(oc_github_read_key "$trust") || {
    oc_local_err 'Falta la clave pública fijada para actualizar.'
    return 4
  }
  for tool in git ssh-keygen timeout; do
    if [[ ! -x $oc_prefix/bin/$tool ]]; then
      oc_local_err "Falta $tool. Comprueba git y OpenSSH en Termux."
      return 4
    fi
  done
  "$oc_prefix/bin/mkdir" -m 700 -- "$oc_github_home" "$oc_github_gitdir" || return 4
  (umask 077; printf 'termuxoc %s\n' "$normalized" > "$oc_github_signers") || return 4
  if [[ -e $oc_github_token || -L $oc_github_token ]]; then
    if ! oc_github_read_token "$oc_github_token" > /dev/null; then
      oc_local_err 'Credencial de GitHub inválida.'
      return 4
    fi
    oc_github_askpass=$stage/github-askpass
    oc_github_write_askpass "$oc_github_askpass" || return 4
  fi
  remote=$(oc_github_remote) || return 4
  oc_github_git 256 init --quiet --bare --template= --object-format=sha1 --initial-branch=main || return 4
  if ! oc_github_git 256 ls-remote --refs --tags "$remote" 'refs/tags/termuxoc-r*' > "$stage/refs"; then
    oc_local_err 'No se pudo consultar las versiones de GitHub.'
    return 4
  fi
  while read -r object ref; do
    [[ $object =~ ^[a-f0-9]{40}$ && $ref =~ ^refs/tags/termuxoc-r([1-9][0-9]{0,8})$ ]] || continue
    candidate=${BASH_REMATCH[1]}
    if (( candidate > sequence )); then
      sequence=$candidate
      selected=$ref
      selected_object=$object
    fi
  done < "$stage/refs"
  if (( sequence <= current )); then
    oc_github_sequence=$current
    return 0
  fi
  if ! oc_github_git 131072 fetch --quiet --depth=1 --no-tags --no-recurse-submodules -- "$remote" "$selected:$selected"; then
    oc_local_err 'No se pudo descargar la versión de GitHub.'
    return 4
  fi
  actual=$(oc_github_git 256 rev-parse --verify "$selected") || return 4
  [[ $actual == "$selected_object" ]] || { oc_local_err 'La etiqueta cambió durante la descarga.'; return 4; }
  [[ $(oc_github_git 256 cat-file -t "$actual") == tag ]] || { oc_local_err 'Se requiere una etiqueta firmada.'; return 4; }
  size=$(oc_github_git 256 cat-file -s "$actual") || return 4
  [[ $size =~ ^[1-9][0-9]{0,4}$ ]] && (( size <= 16384 )) || return 4
  if ! oc_github_git 256 verify-tag "$actual" > /dev/null 2>&1; then
    oc_local_err 'La firma de la etiqueta no corresponde a la clave de confianza.'
    return 4
  fi
  oc_github_git 256 cat-file tag "$actual" > "$stage/tag" || return 4
  {
    IFS= read -r first && IFS= read -r second && IFS= read -r third
  } < "$stage/tag" || return 4
  if [[ ! $first =~ ^object\ ([a-f0-9]{40})$ || $second != 'type commit' || $third != "tag ${selected##*/}" ]]; then
    oc_local_err 'La etiqueta firmada no identifica esta versión y su commit.'
    return 4
  fi
  commit=${BASH_REMATCH[1]}
  if [[ $(oc_github_git 256 cat-file -t "$commit") != commit ]] || ! oc_github_extract "$commit" "$stage/source"; then
    oc_local_err 'La versión firmada no contiene un instalador válido.'
    return 4
  fi
  oc_github_sequence=$sequence
}
