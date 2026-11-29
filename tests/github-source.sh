#!/usr/bin/env bash
set -euo pipefail

repo=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
source "$repo/launcher/workspace.sh"
source "$repo/install/github-source.sh"
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/termuxoc-github.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
origin=$work/origin
oc_prefix=$work/prefix
oc_local_root=$work/installed
mkdir -p -- "$oc_prefix/bin" "$origin" "$oc_local_root"

oc_local_paths() { :; }
oc_local_err() { printf '%s\n' "$*" >&2; }

# MSYS supports the Git operations and signatures, but does not implement RLIMIT_FSIZE.
case $OSTYPE in
  msys*|cygwin*)
    if ! (ulimit -f 256) 2>/dev/null; then
      ulimit() { [[ $1 == -f && $2 =~ ^[0-9]+$ ]]; }
    fi
    ;;
esac

real_bash=$(command -v bash)
real_git=$(command -v git)
real_ssh=$(command -v ssh-keygen)
for tool in stat cmp mktemp ln rm mv mkdir chmod cat timeout env ssh-keygen; do
  path=$(command -v "$tool")
  printf '#!%s\nexec %q "$@"\n' "$real_bash" "$path" > "$oc_prefix/bin/$tool"
  chmod 700 -- "$oc_prefix/bin/$tool"
done

# Remap only the fixed GitHub URL to an offline signed repository. Every other
# command goes through the real Git verifier in the clean production environment.
{
  printf '#!%s\nset -eu\nfixture=%q\nreal_git=%q\nreal_ssh=%q\nreal_bash=%q\n' \
    "$real_bash" "$origin" "$real_git" "$real_ssh" "$real_bash"
  cat <<'WRAPPER'
[[ -z ${GIT_CONFIG_COUNT-} ]]
args=()
for argument in "$@"; do
  if [[ $argument == https://github.com/cryaut/TermuxOC.git ]]; then
    if [[ -f $fixture/../expect-token ]]; then
      expected=$(< "$fixture/../expect-token")
      supplied=$("$real_bash" "$GIT_ASKPASS" "Password for 'https://cryaut@github.com': ")
      [[ $supplied == "$expected" ]]
      if "$real_bash" "$GIT_ASKPASS" "Password for 'https://cryaut@example.invalid': "; then exit 1; fi
    else
      [[ -z ${GIT_ASKPASS-} && -z ${TERMUXOC_GITHUB_TOKEN_FILE-} ]]
    fi
    args+=("$fixture")
  elif [[ $argument == gpg.ssh.program=* ]]; then
    # Git for Windows cannot start the SSH-keygen shell shim through Win32 spawn.
    # Use the same executable that the shim invokes.
    args+=("gpg.ssh.program=$real_ssh")
  else
    args+=("$argument")
  fi
done
if [[ " ${args[*]} " != *' ls-remote '* && " ${args[*]} " != *' fetch '* ]]; then
  [[ -z ${GIT_ASKPASS-} && -z ${TERMUXOC_GITHUB_TOKEN_FILE-} ]]
fi
if [[ " ${args[*]} " == *' verify-tag '* ]]; then
  exec "$real_git" -c protocol.file.allow=always "${args[@]}" 2> "$fixture/../signature.log"
fi
exec "$real_git" -c protocol.file.allow=always "${args[@]}"
WRAPPER
} > "$oc_prefix/bin/git"
chmod 700 -- "$oc_prefix/bin/git"

ssh-keygen -q -t ed25519 -N '' -f "$work/release"
ssh-keygen -q -t ed25519 -N '' -f "$work/other"
fingerprint=$(ssh-keygen -l -E sha256 -f "$work/release.pub" | cut -d' ' -f2)
other_fingerprint=$(ssh-keygen -l -E sha256 -f "$work/other.pub" | cut -d' ' -f2)
pin=$oc_local_root/github-signing-key

if oc_github_configure "$work/release.pub" "$other_fingerprint" > /dev/null 2>&1; then
  printf '%s\n' 'A mismatched fingerprint was accepted.' >&2
  exit 1
fi
test ! -e "$pin"
oc_github_configure "$work/release.pub" "$fingerprint"
oc_github_configure "$work/release.pub" "$fingerprint"
if oc_github_configure "$work/other.pub" "$other_fingerprint" > /dev/null 2>&1; then
  printf '%s\n' 'The enrolled key was replaced.' >&2
  exit 1
fi

git -C "$origin" init -q --template= --object-format=sha1
git -C "$origin" config user.name 'TermuxOC fixture'
git -C "$origin" config user.email 'fixture@example.invalid'
git -C "$origin" config commit.gpgSign false
git -C "$origin" config core.autocrlf false
git -C "$origin" config gpg.format ssh
git -C "$origin" config user.signingKey "$work/release"
git -C "$origin" config core.hooksPath /dev/null
mkdir -p -- "$origin/install" "$origin/launcher" "$origin/guest"
files=(
  install.sh install/platform.sh install/dependencies.sh install/local.sh
  install/github-source.sh install/github-update.sh launcher/oc-termux launcher/workspace.sh
  guest/lab-entrypoint.sh guest/supervised-env.sh guest/supervised-config.json
  guest/provision.sh guest/environment.md guest/pkg-helper.sh guest/preview.py
)
for path in "${files[@]}"; do printf '%s\n' "$path" > "$origin/$path"; done
printf '%s\n' 'not part of the installer' > "$origin/extra-file"
git -C "$origin" add -- .
git -C "$origin" commit -qm 'Valid release'
git -C "$origin" tag -s -m 'Release 9' termuxoc-r9
git -C "$origin" tag -s -m 'Release 10' termuxoc-r10

prepare() {
  local stage=$work/$1 current=$2
  mkdir -- "$stage"
  GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=protocol.file.allow GIT_CONFIG_VALUE_0=never \
    oc_github_prepare "$stage" "$pin" "$current"
}

prepare valid 8 || { cat "$work/signature.log" >&2; exit 1; }
test "$oc_github_sequence" = 10
for path in "${files[@]}"; do cmp -- "$origin/$path" "$work/valid/source/$path"; done
test ! -e "$work/valid/source/extra-file"

printf '%s\n' 'not-a-token' > "$work/invalid-token"
if oc_github_set_token "$work/invalid-token" > /dev/null 2>&1; then
  printf '%s\n' 'An invalid token was enrolled.' >&2
  exit 1
fi
printf '%s\n' 'github_pat_this_is_a_test_fixture_only' > "$work/expect-token"
oc_github_set_token "$work/expect-token"
prepare authenticated 8
test "$oc_github_sequence" = 10
cmp -- "$origin/install.sh" "$work/authenticated/source/install.sh"

prepare no-update 10
test "$oc_github_sequence" = 10
test ! -e "$work/no-update/source"
prepare replay 11
test "$oc_github_sequence" = 11
test ! -e "$work/replay/source"

reject() {
  local stage=$1 expected=$2
  if prepare "$stage" 10 > "$work/$stage.log" 2>&1; then
    printf 'Invalid release was accepted: %s\n' "$stage" >&2
    exit 1
  fi
  grep -Fq -- "$expected" "$work/$stage.log"
  test -z "$oc_github_sequence"
}

git -C "$origin" -c "user.signingKey=$work/other" tag -s -m 'Wrong signing key' termuxoc-r11
reject wrong-key 'La firma de la etiqueta'
git -C "$origin" tag -d termuxoc-r11 > /dev/null

git -C "$origin" update-ref refs/tags/termuxoc-r11 refs/tags/termuxoc-r10
reject renamed-tag 'La etiqueta firmada no identifica'
git -C "$origin" update-ref -d refs/tags/termuxoc-r11

git -C "$origin" tag termuxoc-r11
reject lightweight 'Se requiere una etiqueta firmada'
git -C "$origin" tag -d termuxoc-r11 > /dev/null

blob=$(printf '../outside\n' | git -C "$origin" hash-object -w --stdin)
git -C "$origin" update-index --cacheinfo "120000,$blob,install/local.sh"
git -C "$origin" commit -qm 'Symlink in installer'
git -C "$origin" tag -s -m 'Invalid file' termuxoc-r11
reject symlink 'no contiene un instalador válido'
printf '%s\n' 'GitHub source: signed tag, file allowlist, enrollment, replay and rejection OK.'
