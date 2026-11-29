#!/usr/bin/env bash
set -euo pipefail
server=$1
mode=${2:-checks}
scratch=$(mktemp -d "$HOME/.oc-termux-android.XXXXXXXX")
cd -- "$scratch"
mkdir -p install launcher tests
for file in install.sh install/platform.sh install/registry.sh install/dependencies.sh launcher/oc-termux launcher/workspace.sh tests/registry.sh; do
  curl --max-time 10 -fsS "$server/$file" -o "$file"
done

run() {
  local rc=0
  "$@" || rc=$?
  printf 'exit=%s\n' "$rc"
}

report() {
  printf 'termux_uid=%s\n' "$(id -u)"
  printf 'termux_version=%q\n' "${TERMUX_VERSION-unknown}"
  printf 'apk_release=%q\n' "${TERMUX_APK_RELEASE-unknown}"
  local before after
  before=$(find . -print | sort)
  printf '[plan]\n'
  run bash install.sh --plan
  printf '[doctor]\n'
  run bash launcher/oc-termux doctor --json
  printf '[with-deps]\n'
  run bash install.sh --with-deps
  after=$(find . -print | sort)
  if [[ $before == "$after" && ! -e $HOME/.local/share/oc-termux && ! -e $PREFIX/bin/oc-termux ]]; then
    printf 'install_writes=none\n'
  else
    printf 'install_writes=unexpected\n'
  fi

  source launcher/workspace.sh
  mkdir -p 'fixture/projects/repo con café' fixture/projects/other fixture/projects/.ssh
  local home=$scratch/fixture project="$scratch/fixture/projects/repo con café"
  local status=0
  oc_workspace_snapshot "$project" "$home" "$PREFIX/bin/stat" || status=$?
  printf 'workspace_valid=%s:%s\n' "$oc_workspace_reason" "$status"
  local identity=$oc_workspace_identity
  mv -- "$project" "$project.old"
  mkdir -- "$project"
  status=0
  oc_workspace_revalidate "$project" "$home" "$PREFIX/bin/stat" "$identity" || status=$?
  printf 'workspace_replaced=%s:%s\n' "$oc_workspace_reason" "$status"
  ln -s -- "$home/projects/other" "$home/projects/link"
  for pair in 'link:ERR_LINK' '.ssh:ERR_PATH' '../señuelo:ERR_PATH'; do
    status=0
    oc_workspace_snapshot "$home/projects/${pair%%:*}" "$home" "$PREFIX/bin/stat" || status=$?
    printf 'workspace_reject=%s:%s:%s\n' "${pair#*:}" "$oc_workspace_reason" "$status"
  done
  if command -v flock >/dev/null; then
    printf '[registry]\n'
    run bash tests/registry.sh
  else
    printf 'registry=BLOCKED_MISSING_FLOCK\n'
  fi
}

run_lifecycle() {
  local file package node_bin version runtime_lib
  local -a packages=(
    c-ares=1.34.9 libicu=79.1 libsqlite=3.54.1-1 nodejs-lts=24.22.3
  )
  export LC_ALL=C
  for runtime_lib in libc++ openssl zlib; do
    version=$(apt-cache policy "$runtime_lib" | sed -n 's/^  Candidate: //p') || return
    if [[ ! $version =~ ^[0-9][0-9A-Za-z.+:~-]*$ ]]; then
      printf 'APT no ofrece una versión utilizable de %s\n' "$runtime_lib" >&2
      return 1
    fi
    packages+=("$runtime_lib=$version")
  done
  local -a files=(
    install/lifecycle.mjs install/lifecycle-cli.mjs install/manifest.mjs install/slot-verify.sh
    install/https-source.mjs install/proot-backend.mjs tests/lab-fixtures.mjs tests/lifecycle.test.mjs
    tests/manifest.test.mjs tests/https-source.test.mjs tests/proot-backend.test.mjs tests/supervised.test.mjs
    tools/verify-guest.mjs tools/build-guest.sh guest/Dockerfile guest/lab-entrypoint.sh
    guest/supervised-env.sh guest/supervised-config.json
  )
  mkdir -p guest tools
  for file in "${files[@]}"; do
    if ! curl --max-time 10 -fsS "$server/$file" -o "$file"; then
      printf 'No se pudo descargar el archivo de ensayo %s\n' "$file" >&2
      return 1
    fi
  done
  printf '[runtime-attachments]\n'
  mkdir -m 700 packages runtime || return
  ( cd packages && timeout 110 apt-get -o Acquire::Retries=0 -o Acquire::https::Timeout=20 download "${packages[@]}" ) || return
  for package in packages/*.deb; do
    dpkg-deb --field "$package" Package Version Architecture || return
    dpkg-deb --extract "$package" runtime || return
  done
  node_bin=$scratch/runtime$PREFIX/bin/node
  local node_libs="$scratch/runtime$PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  LD_LIBRARY_PATH=$node_libs "$node_bin" --version || return
  printf '[registry]\n'
  bash tests/registry.sh || return
  printf '[lifecycle]\n'
  # The report endpoint accepts at most 16 KiB, so keep only result lines and failure details.
  local rc=0
  LD_LIBRARY_PATH=$node_libs "$node_bin" --test --test-reporter=tap tests/manifest.test.mjs tests/lifecycle.test.mjs tests/https-source.test.mjs tests/proot-backend.test.mjs tests/supervised.test.mjs > tap.txt 2>&1 || rc=$?
  grep -E '^ *(not ok|ok) |^ *# (tests|pass|fail|skipped)|^ *(error|expected|actual|failureType):' tap.txt | cut -c1-170 || :
  return "$rc"
}

if [[ $mode == lifecycle ]]; then
  {
    printf 'termux_uid=%s\n' "$(id -u)"
    rc=0
    run_lifecycle || rc=$?
    printf 'exit=%s\n' "$rc"
    if (( rc == 0 )); then printf 'lab_lifecycle=PASS\n'; else printf 'lab_lifecycle=FAIL\n'; fi
  } > report.txt 2>&1
elif [[ $mode == node-plan ]]; then
  {
    report
    printf '[node-runtime]\n'
    if command -v node >/dev/null; then run node --version; fi
    printf '[apt-simulation-node]\n'
    export LC_ALL=C
    rc=0
    timeout 30 apt-get -s --no-install-recommends install nodejs-lts > apt-plan.txt 2>&1 || rc=$?
    cat apt-plan.txt
    printf 'exit=%s\n' "$rc"
    source install/dependencies.sh
    status=ERR_APT_PLAN
    if (( rc == 0 )); then status=$(oc_apt_plan_status < apt-plan.txt) || true; fi
    printf 'node_apt_policy=%s\n' "$status"
  } > report.txt 2>&1
elif [[ $mode == deps-plan ]]; then
  {
    printf 'termux_uid=%s\n[apt-update]\n' "$(id -u)"
    export LC_ALL=C
    run timeout 90 apt-get -o Acquire::Retries=0 -o Acquire::https::Timeout=20 update --error-on=any
    printf '[apt-simulation]\n'
    rc=0
    timeout 30 apt-get -s --no-install-recommends install proot proot-distro > apt-plan.txt 2>&1 || rc=$?
    cat apt-plan.txt
    printf 'exit=%s\n' "$rc"
    source install/dependencies.sh
    status=ERR_APT_PLAN
    if (( rc == 0 )); then status=$(oc_apt_plan_status < apt-plan.txt) || true; fi
    printf 'apt_policy=%s\n' "$status"
    if [[ $status == ERR_APT_CHANGES ]] && version=$(dpkg-query -W -f='${Version}' ncurses); then
      printf '[apt-simulation-keep-ncurses]\n'
      run timeout 30 apt-get -s --no-install-recommends install proot proot-distro "ncurses=$version"
    fi
  } > report.txt 2>&1
else
  report > report.txt 2>&1
fi
curl --max-time 10 -fsS --data-binary @report.txt "$server/report"
