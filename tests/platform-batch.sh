#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=install/platform.sh
source ./install/platform.sh
while IFS=$'\t' read -r -a values; do
  oc_platform_status "${values[@]}"
done
