#!/usr/bin/env bash
set -euo pipefail

if (( $# != 2 )); then
  printf '%s\n' 'Uso: bash tools/build-guest.sh EJECUTABLE_VERIFICADO DIRECTORIO_NUEVO' >&2
  exit 2
fi
if [[ $(uname -s) != Linux || $(uname -m) != aarch64 ]]; then
  printf '%s\n' 'El invitado se construye en un host Linux ARM64 nativo.' >&2
  exit 3
fi

repo=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
upstream="$repo/manifests/upstream-v2.4.2.json"
build="$repo/manifests/guest-build.json"
asset_hash=$(jq -er .executable.sha256 "$upstream")
version=$(jq -er .tag "$upstream")
platform=$(jq -er .smokeImage.platform "$upstream")
image=$(jq -er .smokeImage.reference "$upstream")
buildkit=$(jq -er .buildkit "$build")
epoch=$(jq -er .sourceDateEpoch "$build")

executable=$(realpath -e -- "$1")
[[ -f $executable && $asset_hash =~ ^[a-f0-9]{64}$ ]]
mkdir -- "$2"
output=$(CDPATH= cd -- "$2" && pwd -P)
context=$(mktemp -d "$output/context.XXXXXXXX")
builder="oc-termux-${context##*.}"
tag="oc-termux-lab:${context##*.}"
builder_created=false
image_loaded=false

cleanup() {
  if [[ $image_loaded == true ]]; then docker image rm "$tag" >/dev/null || true; fi
  if [[ $builder_created == true ]]; then docker buildx rm "$builder" >/dev/null || true; fi
  rm -f -- "$context/Dockerfile" "$context/debian.sources" "$context/inrelease.sha256" \
    "$context/lab-entrypoint.sh" "$context/supervised-env.sh" "$context/supervised-config.json" "$context/opencode"
  rmdir -- "$context"
}
trap cleanup EXIT

cp -- "$repo/guest/"{Dockerfile,debian.sources,inrelease.sha256,lab-entrypoint.sh,supervised-env.sh,supervised-config.json} "$context/"
cp -- "$executable" "$context/opencode"
(cd -- "$context" && printf '%s  %s\n' "$asset_hash" opencode | sha256sum --check --status)

[[ -s /etc/ssl/certs/ca-certificates.crt ]]
server_arch=$(docker info --format '{{.Architecture}}')
[[ $server_arch == aarch64 || $server_arch == arm64 ]]
docker buildx version
docker buildx create --name "$builder" --driver docker-container --driver-opt "image=$buildkit"
builder_created=true
docker buildx build --builder "$builder" --platform "$platform" \
  --tag "$tag" --provenance=false --sbom=false \
  --build-arg "DEBIAN_IMAGE=$image" --build-arg "SOURCE_DATE_EPOCH=$epoch" \
  --secret id=snapshot_ca,src=/etc/ssl/certs/ca-certificates.crt \
  --metadata-file "$output/build.json" \
  --output "type=docker,dest=$output/guest.oci.tar,compression=gzip,oci-mediatypes=true,rewrite-timestamp=true" \
  "$context"
node "$repo/tools/verify-guest.mjs" "$output/guest.oci.tar" > "$output/oci.json"
docker image load --input "$output/guest.oci.tar"
image_loaded=true
[[ $(docker image inspect --format '{{.Id}}' "$tag") == "$(jq -er .configDigest "$output/oci.json")" ]]

runtime=(docker run --rm --pull never --platform "$platform" --network none --read-only
  --cap-drop ALL --security-opt no-new-privileges
  --tmpfs /tmp:rw,nosuid,nodev,size=128m --env HOME=/tmp "$tag")
timeout 30s "${runtime[@]}" --self-test | tee "$output/self-test.txt"
actual_version=$(timeout 30s "${runtime[@]}" --version)
printf '%s\n' "$actual_version" > "$output/version.txt"
[[ $actual_version == "opencode $version" ]]
timeout 30s "${runtime[@]}" --help > "$output/help.txt"
test -s "$output/help.txt"

timeout 30s docker run --rm --pull never --platform "$platform" --network none --read-only \
  --cap-drop ALL --security-opt no-new-privileges --entrypoint /bin/cat "$tag" \
  /usr/local/share/oc-termux/packages.tsv > "$output/packages.tsv"
(cd -- "$output" && sha256sum guest.oci.tar > guest.oci.tar.sha256)
