#!/usr/bin/env bash
# Verifier passed to oc_registry_transition. It runs under the registry lock,
# right before the pointer changes, and needs only Bash and coreutils.
# The size and digests come from the signature-checked snapshot held by the
# lifecycle process. Check the files again immediately before activation.
set -euo pipefail

[[ $# == 5 ]] || exit 1
slot=$1
bytes=$2
artifact_sha=$3
manifest_sha=$4
signature_sha=$5
meta=$slot/payload.meta
artifact=$slot/artifact.bin
manifest=$slot/manifest.json
signature=$slot/manifest.sig
[[ $bytes =~ ^[1-9][0-9]{0,8}$ ]] && (( bytes <= 536870912 )) || exit 1
for digest in "$artifact_sha" "$manifest_sha" "$signature_sha"; do
  [[ $digest =~ ^[0-9a-f]{64}$ ]] || exit 1
done
for file in "$meta" "$artifact" "$manifest" "$signature"; do
  [[ -f $file && ! -L $file ]] || { printf 'slot-verify: falta %s\n' "${file##*/}" >&2; exit 1; }
done
(( $(stat -c %s -- "$meta") <= 256 )) || exit 1
(( $(stat -c %s -- "$manifest") <= 65536 )) || exit 1
(( $(stat -c %s -- "$signature") <= 256 )) || exit 1
[[ $(<"$meta") == "bytes=$bytes"$'\n'"sha256=$artifact_sha" ]] || exit 1
[[ $(stat -c %s -- "$artifact") == "$bytes" ]] || { printf '%s\n' 'slot-verify: tamaño' >&2; exit 1; }

check_hash() {
  local actual
  actual=$(sha256sum < "$1") || return 1
  [[ ${actual%% *} == "$2" ]] || { printf 'slot-verify: SHA-256 de %s\n' "${1##*/}" >&2; return 1; }
}

check_hash "$manifest" "$manifest_sha"
check_hash "$signature" "$signature_sha"
check_hash "$artifact" "$artifact_sha"
