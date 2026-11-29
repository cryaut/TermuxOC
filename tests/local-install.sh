#!/usr/bin/env bash
# Behavior tests for install/local.sh against a simulated phone. Run by tests/local-install.test.mjs.
# curl, proot-distro and apt-get are stand-ins that log every call. Nothing touches the network.
# Output: one "PASS name" or "FAIL name" line per check; exit 1 if any check fails.
set -uo pipefail

repo=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
failures=0

# Some hosts (Git for Windows on NTFS) cannot represent POSIX modes, so `install -d -m 700` and
# `mkdir -m 700` fail even though the installer is correct. Only then, wrap those two tools so they
# create the directory and ignore the mode. Linux and Termux always use the real tools.
real_mkdir=$(command -v mkdir)
if ! install -d -m 700 -- "$work/mode-probe" 2>/dev/null; then
  shim=$work/shim
  "$real_mkdir" -p -- "$shim"
  cat > "$shim/install" <<'SHIM'
#!/usr/bin/env bash
mode=755 dirs=()
while (( $# )); do
  case $1 in
    -d) shift ;;
    -m) mode=$2; shift 2 ;;
    --) shift; dirs+=("$@"); break ;;
    *) dirs+=("$1"); shift ;;
  esac
done
for d in "${dirs[@]}"; do mkdir -p -- "$d" || exit 1; chmod "$mode" -- "$d" 2>/dev/null || true; done
SHIM
  cat > "$shim/mkdir" <<SHIM
#!/usr/bin/env bash
args=()
while (( \$# )); do
  case \$1 in -m) shift 2 ;; -m*) shift ;; *) args+=("\$1"); shift ;; esac
done
exec $real_mkdir "\${args[@]}"
SHIM
  chmod 755 "$shim/install" "$shim/mkdir"
  PATH=$shim:$PATH
  printf 'NOTA el anfitrión no representa modos POSIX: install y mkdir usan dobles\n'
fi
rmdir -- "$work/mode-probe" 2>/dev/null || true

pass() { printf 'PASS %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1"; failures=$((failures + 1)); }
skip() { printf 'SKIP %s\n' "$1"; }
check() { local name=$1; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }
no() { ! "$@"; }

# ---- fixtures: a tiny stand-in for the OpenCode release ----------------------------------
fixture=$work/fixture
mkdir -p "$fixture/one" "$fixture/two"
printf 'ejecutable de prueba\n' > "$fixture/one/opencode"
printf 'otro archivo\n' > "$fixture/one/extra"
cp -- "$fixture/one/opencode" "$fixture/two/opencode"
tar -czf "$fixture/asset.tar.gz" -C "$fixture/one" opencode
tar -czf "$fixture/asset-two.tar.gz" -C "$fixture/one" opencode extra
asset_bytes=$(stat -c %s "$fixture/asset.tar.gz")
asset_sha=$(sha256sum "$fixture/asset.tar.gz"); asset_sha=${asset_sha%% *}
exe_bytes=$(stat -c %s "$fixture/one/opencode")
exe_sha=$(sha256sum "$fixture/one/opencode"); exe_sha=${exe_sha%% *}
{ head -c $((asset_bytes - 1)) "$fixture/asset.tar.gz"; printf 'X'; } > "$fixture/asset-tampered.tar.gz"
head -c $((asset_bytes - 5)) "$fixture/asset.tar.gz" > "$fixture/asset-short.tar.gz"
url=https://example.invalid/opencode-linux-arm64.tar.gz
wheel_url=https://example.invalid/python_pptx-1.0.2-py3-none-any.whl
printf 'rueda de prueba de python-pptx\n' > "$fixture/wheel.whl"
wheel_bytes=$(stat -c %s "$fixture/wheel.whl")
wheel_sha=$(sha256sum "$fixture/wheel.whl"); wheel_sha=${wheel_sha%% *}
printf 'rueda de prueba ALTERADA!!!!!\n' | head -c "$wheel_bytes" > "$fixture/wheel-tampered.whl"
image='debian:13-slim@sha256:0000000000000000000000000000000000000000000000000000000000000000'

# ---- the stand-ins for the phone's tools ---------------------------------------------------
write_stubs() {
  local bin=$1 tool real
  mkdir -p "$bin"
  for tool in tar sha256sum stat realpath; do
    real=$(command -v "$tool")
    printf '#!/usr/bin/env bash\nexec %q "$@"\n' "$real" > "$bin/$tool"
    chmod 755 "$bin/$tool"
  done
  cat > "$bin/curl" <<'STUB'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "$FAKE_LOG"
out= target=
while (( $# )); do
  case $1 in
    --output) out=$2; shift 2 ;;
    -*) shift ;;
    *) target=$1; shift ;;
  esac
done
[[ $target == "$FAKE_URL" || $target == "$FAKE_WHEEL_URL" ]] && [[ -n $out ]] || exit 22
if [[ $target == "$FAKE_WHEEL_URL" ]]; then cp -- "$FAKE_WHEEL" "$out"; else cp -- "$FAKE_ASSET" "$out"; fi
STUB
  cat > "$bin/termux-open" <<'STUB'
#!/usr/bin/env bash
printf 'termux-open %s\n' "$*" >> "$FAKE_LOG"
STUB
  cat > "$bin/apt-get" <<'STUB'
#!/usr/bin/env bash
printf 'apt-get %s\n' "$*" >> "$FAKE_LOG"
if [[ $1 == -s ]]; then
  case ${FAKE_APT:-ok} in
    ok)
      printf 'Inst proot (5.1.107.102 termux-main [aarch64])\nInst proot-distro (5.10.3 termux-main [all])\n'
      printf 'Conf proot (5.1.107.102 termux-main [aarch64])\nConf proot-distro (5.10.3 termux-main [all])\n'
      printf '0 upgraded, 2 newly installed, 0 to remove and 0 not upgraded.\n'
      ;;
    upgrade)
      printf 'The following packages will be upgraded:\n  ncurses\n'
      printf 'Inst ncurses [6.5] (6.6 termux-main [aarch64])\nInst proot (5.1.107.102 termux-main [aarch64])\n'
      printf '1 upgraded, 1 newly installed, 0 to remove and 0 not upgraded.\n'
      ;;
  esac
  exit 0
fi
[[ ${FAKE_APT_INSTALL_FAIL:-0} == 1 ]] && exit 100
cp -- "$FAKE_STUBS/proot-distro" "$FAKE_PREFIX/bin/proot-distro"
cp -- "$FAKE_STUBS/proot" "$FAKE_PREFIX/bin/proot"
chmod 755 "$FAKE_PREFIX/bin/proot-distro" "$FAKE_PREFIX/bin/proot"
STUB
  cat > "$bin/apt-cache" <<'STUB'
#!/usr/bin/env bash
printf 'apt-cache %s\n' "$*" >> "$FAKE_LOG"
if [[ $1 == policy ]]; then
  printf '%s:\n  Installed: (none)\n  Candidate: %s\n  Version table:\n' "$2" "${FAKE_CANDIDATE:-5.10.3}"
  exit 0
fi
exit 1
STUB
  printf '#!/usr/bin/env bash\nexit 0\n' > "$bin/proot"
  chmod 755 "$bin/apt-cache"
  cat > "$bin/proot-distro" <<'STUB'
#!/usr/bin/env bash
printf 'proot-distro %s\n' "$*" >> "$FAKE_LOG"
containers=$FAKE_PREFIX/var/lib/proot-distro/containers
case $1 in
  run)
    if [[ ${2-} == --help ]]; then
      printf "Usage: --isolated --bind --user --work-dir\nPRoot-Distro version '%s' by Termux (@sylirre).\n" "${FAKE_PD_VERSION:-5.10.3}" >&2
      exit 0
    fi
    ;;
  list)
    if [[ -d $containers ]]; then for d in "$containers"/*; do [[ -d $d ]] && printf '%s\n' "${d##*/}"; done; fi
    exit 0
    ;;
  install)
    [[ ${FAKE_PD_INSTALL_FAIL:-0} == 1 ]] && exit 1
    name=$3
    mkdir -p "$containers/$name/rootfs"
    printf '%s\n' "${@: -1}" > "$containers/$name/manifest.json"
    exit 0
    ;;
  copy)
    name=${3%%:*}; dest=${3#*:}
    mkdir -p "$containers/$name/rootfs/tmp"
    cp -- "$2" "$containers/$name/rootfs$dest"
    exit 0
    ;;
  remove)
    rm -rf -- "$containers/${@: -1}"
    exit 0
    ;;
  login)
    case " $* " in
      *' /tmp/oc-provision.sh '*)
        [[ ${FAKE_PD_PROVISION_FAIL:-0} == 1 ]] && exit 1
        sleep "${FAKE_PD_PROVISION_SLEEP:-0}"
        printf 'provision=OK\n'; exit 0 ;;
      *' --self-test '*)
        [[ ${FAKE_PD_SELFTEST_FAIL:-0} == 1 ]] && { printf 'self-test roto\n' >&2; exit 1; }
        exit 0 ;;
      *' --python-test '*)
        [[ ${FAKE_PY_FAIL:-0} == 1 ]] && { printf 'ModuleNotFoundError: pptx\n' >&2; exit 1; }
        printf 'python-libs=OK\n'; exit 0 ;;
      *' --version '*) printf '%s\n' "${FAKE_VERSION:-opencode v2.4.2}"; exit 0 ;;
      *' --open '*) printf 'OPEN\n'; exit 0 ;;
      *' /usr/local/libexec/oc-termux-preview.py '*) printf 'SERVING\n'; exit 0 ;;
      *' /usr/local/libexec/oc-termux-pkg plan '*)
        [[ ${FAKE_PKG_PLAN_FAIL:-0} == 1 ]] && { printf 'E: Unable to locate package\n' >&2; exit 100; }
        printf 'Reading package lists...\nInst libfoo (1.0 Debian:13.0 [arm64])\nInst python3-numpy (1:2.2.4 Debian:13.0 [arm64])\n'
        [[ ${FAKE_PKG_REMOVE:-0} == 1 ]] && printf 'Remv libbar [2.0]\n'
        printf '0 upgraded, 2 newly installed, 0 to remove and 0 not upgraded.\n'; exit 0 ;;
      *' /usr/local/libexec/oc-termux-pkg install '*)
        [[ ${FAKE_PKG_INSTALL_FAIL:-0} == 1 ]] && exit 100
        exit 0 ;;
    esac
    ;;
esac
exit 2
STUB
  chmod 755 "$bin/curl" "$bin/apt-get" "$bin/proot" "$bin/proot-distro" "$bin/termux-open"
}

new_phone() {
  phone=$work/phone-$1
  rm -rf -- "$phone"
  mkdir -p "$phone/home" "$phone/prefix/bin" "$phone/stubs"
  write_stubs "$phone/stubs"
  cp -- "$phone/stubs/"* "$phone/prefix/bin/"
  : > "$phone/log"
  export FAKE_LOG=$phone/log FAKE_URL=$url FAKE_ASSET=$fixture/asset.tar.gz FAKE_PREFIX=$phone/prefix FAKE_STUBS=$phone/stubs
  export FAKE_WHEEL_URL=$wheel_url FAKE_WHEEL=$fixture/wheel.whl
  unset FAKE_APT FAKE_APT_INSTALL_FAIL FAKE_CANDIDATE FAKE_PD_VERSION FAKE_PD_INSTALL_FAIL FAKE_PD_PROVISION_FAIL FAKE_PD_PROVISION_SLEEP FAKE_PD_SELFTEST_FAIL FAKE_VERSION FAKE_PY_FAIL FAKE_PKG_PLAN_FAIL FAKE_PKG_REMOVE FAKE_PKG_INSTALL_FAIL
}

# Loads the installer and sets the variables the platform probe would set on a supported phone.
load() {
  # shellcheck source=../install/local.sh
  source "$repo/install/local.sh"
  # shellcheck source=../launcher/workspace.sh
  source "$repo/launcher/workspace.sh"
  oc_local_pins() {
    oc_pin_tag=v2.4.2 oc_pin_url=$url oc_pin_bytes=$asset_bytes oc_pin_sha256=$asset_sha
    oc_pin_pptx_url=$wheel_url oc_pin_pptx_bytes=$wheel_bytes oc_pin_pptx_sha256=$wheel_sha
    oc_pin_exe_bytes=$exe_bytes oc_pin_exe_sha256=$exe_sha oc_pin_image=$image
    oc_pin_proot_distro=5.10.3 oc_pin_free_kib=1000 oc_pin_container=oc-termux
  }
  oc_host=android oc_profile=OK oc_origin=fdroid oc_home=$phone/home oc_prefix=$phone/prefix
  oc_kernel=aarch64 oc_android_abi=arm64-v8a oc_packages=aarch64 oc_process=aarch64
  oc_api=35 oc_page_size=4096 oc_free_kib=9999999
}

calls() { grep -c "^$1" "$phone/log" || true; }
has_call() { grep -Fq -- "$1" "$phone/log"; }
untouched() {
  local root=$phone/home/.local/share/oc-termux
  [[ ! -e $phone/prefix/bin/oc-termux && ! -e $root/local.receipt && ! -e $root/app && ! -e $root/staging ]] &&
    [[ ! -e $phone/prefix/var/lib/proot-distro/containers/oc-termux ]]
}
run_install() { ( load; oc_local_install "$1" ) > "$phone/out" 2> "$phone/err"; echo $?; }

# ---- 1. happy path, open and uninstall -----------------------------------------------------
new_phone happy
rc=$(run_install yes)
check 'instala: código 0' test "$rc" = 0
check 'instala: recibo, wrapper y copia de la app' bash -c "[[ -f '$phone/home/.local/share/oc-termux/local.receipt' && -x '$phone/prefix/bin/oc-termux' && -f '$phone/home/.local/share/oc-termux/app/launcher/oc-termux' ]]"
check 'instala: el wrapper lleva su marca' grep -q '^# oc-termux-wrapper' "$phone/prefix/bin/oc-termux"
check 'instala: la carpeta temporal se borra' test ! -e "$phone/home/.local/share/oc-termux/staging"
check 'instala: descarga solo por https con tope de tamaño' bash -c "grep -F -- '--proto =https' '$phone/log' | grep -F -- '--max-filesize $asset_bytes' | grep -Fq -- '--proto-redir =https'"
check 'instala: crea el contenedor con imagen fijada y ARM64' has_call "proot-distro install --name oc-termux --architecture aarch64 $image"
check 'instala: copia los 9 archivos al contenedor' test "$(calls 'proot-distro copy')" = 9
check 'instala: el ejecutable copiado es el verificado' cmp -s "$fixture/one/opencode" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs/tmp/oc-opencode"
check 'instala: la rueda de PowerPoint verificada conserva su nombre' cmp -s "$fixture/wheel.whl" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs/tmp/${wheel_url##*/}"
check 'instala: copia las instrucciones del entorno y el ayudante de paquetes' bash -c "cmp -s '$repo/guest/environment.md' '$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs/tmp/oc-environment.md' && cmp -s '$repo/guest/pkg-helper.sh' '$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs/tmp/oc-pkg-helper.sh'"
check 'instala: copia el servidor de vista previa' cmp -s "$repo/guest/preview.py" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs/tmp/oc-preview.py"
check 'instala: comprueba Python y las bibliotecas como usuario sin privilegios' bash -c "grep -F -- 'login --isolated --user oc-termux --bind' '$phone/log' | grep -Fq -- '-- /usr/local/libexec/oc-termux-lab --python-test'"
check 'instala: la política copiada es la del repositorio' cmp -s "$repo/guest/supervised-config.json" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs/tmp/oc-supervised-config.json"
check 'instala: configura el contenedor como root aislado' has_call 'proot-distro login --isolated oc-termux -- /bin/sh /tmp/oc-provision.sh'
check 'instala: prueba como usuario sin privilegios sin red de carpetas ajenas' bash -c "grep -F -- 'login --isolated --user oc-termux --bind' '$phone/log' | grep -Fq -- '--work-dir /workspace oc-termux -- /usr/local/libexec/oc-termux-lab --self-test'"
check 'instala: el recibo fija la versión y los hashes' bash -c "grep -Fxq 'tag=v2.4.2' '$phone/home/.local/share/oc-termux/local.receipt' && grep -Fxq 'asset_sha256=$asset_sha' '$phone/home/.local/share/oc-termux/local.receipt'"

mkdir -p "$phone/home/projects/demo"
chmod 700 "$phone/home/projects" "$phone/home/projects/demo"
: > "$phone/log"
out=$( ( load; oc_local_open "$phone/home/projects/demo" ) 2>&1 ); rc=$?
check 'abre: código 0' test "$rc" = 0
key=$(printf '%s\n' "$phone/home/projects/demo" | sha256sum); key=${key%% *}
state=$phone/home/.local/share/oc-termux/state/projects/$key
check 'abre: lanza el contenedor con solo los dos enlaces y el directorio de trabajo' has_call "proot-distro login --isolated --user oc-termux --bind $phone/home/projects/demo:/workspace --bind $state:/oc-termux-state --work-dir /workspace oc-termux -- /usr/local/libexec/oc-termux-lab --open"
check 'abre: crea el estado privado del proyecto con su marca' grep -Fxq 'supervised-v1' "$state/.termuxoc-state"
check 'abre: el estado no queda dentro del proyecto' test ! -e "$phone/home/projects/demo/.termuxoc-state"
printf 'incorrecta\n' > "$state/.termuxoc-state"
out=$( ( load; oc_local_open "$phone/home/projects/demo" ) 2>&1 ); rc=$?
check 'abre: rechaza una marca de estado inválida' test "$rc" = 5
printf 'supervised-v1\n' > "$state/.termuxoc-state"

mkdir -p "$phone/outside"
out=$( ( load; oc_local_open "$phone/outside" ) 2>&1 ); rc=$?
check 'abre: rechaza un proyecto fuera de ~/projects' test "$rc" = 5
out=$( ( load; oc_local_open "$phone/home/projects/../projects/demo" ) 2>&1 ); rc=$?
check 'abre: rechaza rutas con ..' test "$rc" = 5

# ---- 1b. export, serve and pkg --------------------------------------------------------------------
project=$phone/home/projects/demo
mkdir -p "$project/salida" "$project/.git"
printf 'pdf de prueba\n' > "$project/salida/informe.pdf"
printf 'secreto\n' > "$project/.git/config"
printf 'clave privada\n' > "$phone/home/secreto.txt"
exportit() { ( load; oc_local_export "$@" ) > "$phone/out" 2> "$phone/err"; echo $?; }
: > "$phone/log"
rc=$(exportit demo salida/informe.pdf)
check 'export: comparte un archivo del proyecto con termux-open' bash -c "test '$rc' = 0 && grep -Fxq 'termux-open --send $project/salida/informe.pdf' '$phone/log'"
for bad in '../secreto.txt' 'salida/../../secreto.txt' '/etc/passwd' 'salida/' '' 'salida//informe.pdf' '.git/config' 'salida' 'no-existe.pdf' 'a:b'; do
  : > "$phone/log"
  rc=$(exportit demo "$bad")
  check "export: rechaza «$bad»" bash -c "test '$rc' = 5 && ! grep -Fq termux-open '$phone/log'"
done
rc=$(exportit '../otro' salida/informe.pdf)
check 'export: rechaza un nombre de proyecto con ..' test "$rc" = 5
rc=$(exportit sin-proyecto salida/informe.pdf)
check 'export: rechaza un proyecto que no existe' test "$rc" = 5
if ln -s "$phone/home/secreto.txt" "$project/salida/enlace.pdf" 2>/dev/null && [[ -L $project/salida/enlace.pdf ]]; then
  : > "$phone/log"
  rc=$(exportit demo salida/enlace.pdf)
  check 'export: no sigue un enlace simbólico hacia un archivo privado' bash -c "test '$rc' = 5 && ! grep -Fq termux-open '$phone/log'"
  ln -s "$phone/home/projects/demo/salida" "$project/atajo" 2>/dev/null
  : > "$phone/log"
  rc=$(exportit demo atajo/informe.pdf)
  check 'export: no atraviesa una carpeta enlazada' bash -c "test '$rc' = 5 && ! grep -Fq termux-open '$phone/log'"
else
  skip 'export: enlaces simbólicos (este anfitrión no los admite)'
fi
mv -- "$phone/prefix/bin/termux-open" "$phone/prefix/bin/termux-open.off"
rc=$(exportit demo salida/informe.pdf)
check 'export: sin termux-open falla con código 4 y dice cómo arreglarlo' bash -c "test '$rc' = 4 && grep -Fq 'pkg install termux-tools' '$phone/err'"
mv -- "$phone/prefix/bin/termux-open.off" "$phone/prefix/bin/termux-open"

serveit() { ( load; oc_local_serve "$@" ) > "$phone/out" 2> "$phone/err"; echo $?; }
: > "$phone/log"
rc=$(serveit demo)
check 'serve: pide index.html cuando falta la salida web' bash -c "test '$rc' = 5 && grep -Fq 'salida/web/' '$phone/err' && ! grep -Fq oc-termux-preview.py '$phone/log'"
mkdir -p "$project/salida/web"
printf '<!doctype html><title>Vista previa</title>\n' > "$project/salida/web/index.html"
rc=$(serveit demo)
check 'serve: enlaza solo salida/web como usuario sin privilegios' bash -c "test '$rc' = 0 && grep -Fxq 'proot-distro login --isolated --user oc-termux --bind $project/salida/web:/workspace --work-dir /workspace oc-termux -- python3 /usr/local/libexec/oc-termux-preview.py 8000' '$phone/log'"
: > "$phone/log"
rc=$(serveit demo 8123)
check 'serve: acepta otro puerto' bash -c "test '$rc' = 0 && grep -Fq 'oc-termux-preview.py 8123' '$phone/log'"
for badport in abc 80 1023 65536 70000 8000x '8000;ls' '-1' ''; do
  : > "$phone/log"
  rc=$(serveit demo "$badport")
  check "serve: rechaza el puerto «$badport»" bash -c "test '$rc' = 2 && ! grep -Fq oc-termux-preview.py '$phone/log'"
done
rc=$(serveit sin-proyecto)
check 'serve: rechaza un proyecto que no existe' test "$rc" = 5

pkgit() { ( load; oc_local_pkg "$@" ) > "$phone/out" 2> "$phone/err" < /dev/null; echo $?; }
: > "$phone/log"
rc=$(pkgit yes python3-numpy libfoo)
check 'pkg: planea, muestra el plan e instala' bash -c "test '$rc' = 0 && grep -Fq 'Inst python3-numpy' '$phone/out' && grep -Fxq 'proot-distro login --isolated oc-termux -- /usr/local/libexec/oc-termux-pkg plan python3-numpy libfoo' '$phone/log' && grep -Fxq 'proot-distro login --isolated oc-termux -- /usr/local/libexec/oc-termux-pkg install python3-numpy libfoo' '$phone/log'"
for badpkg in 'Foo' '-oAPT::x=1' 'a;b' '$(id)' 'a b' '../x' '.x' 'x*' 'python3-numpy-' ''; do
  : > "$phone/log"
  rc=$(pkgit yes "$badpkg")
  check "pkg: rechaza el nombre «$badpkg»" bash -c "test '$rc' = 2 && ! grep -Fq 'proot-distro login' '$phone/log'"
done
: > "$phone/log"
rc=$(pkgit no python3-numpy)
check 'pkg: sin confirmación no instala (código 7)' bash -c "test '$rc' = 7 && ! grep -Fq 'oc-termux-pkg install' '$phone/log'"
export FAKE_PKG_REMOVE=1; : > "$phone/log"
rc=$(pkgit yes python3-numpy)
check 'pkg: si el plan quita un paquete, no instala (código 4)' bash -c "test '$rc' = 4 && ! grep -Fq 'oc-termux-pkg install' '$phone/log'"
unset FAKE_PKG_REMOVE
export FAKE_PKG_PLAN_FAIL=1; : > "$phone/log"
rc=$(pkgit yes paquete-que-no-existe)
check 'pkg: si Debian no encuentra el paquete, no instala (código 4)' bash -c "test '$rc' = 4 && ! grep -Fq 'oc-termux-pkg install' '$phone/log'"
unset FAKE_PKG_PLAN_FAIL
export FAKE_PKG_INSTALL_FAIL=1
rc=$(pkgit yes python3-numpy)
check 'pkg: si la instalación falla devuelve código 4' test "$rc" = 4
unset FAKE_PKG_INSTALL_FAIL
many=(); for i in $(seq 1 21); do many+=("pkg$i"); done
rc=$(pkgit yes "${many[@]}")
check 'pkg: rechaza más de 20 paquetes' test "$rc" = 2

( load; oc_local_uninstall ) > "$phone/out" 2> "$phone/err"; rc=$?
check 'desinstala: código 0' test "$rc" = 0
check 'desinstala: quita contenedor, comando, copia y recibo' untouched
check 'desinstala: conserva proyectos y estado' bash -c "[[ -d '$phone/home/projects/demo' && -f '$state/.termuxoc-state' ]]"

# ---- 2. integrity: nothing unverified is used -------------------------------------------------
for scenario in tampered short; do
  new_phone "bad-$scenario"
  export FAKE_ASSET=$fixture/asset-$scenario.tar.gz
  rc=$(run_install yes)
  check "integridad ($scenario): código 11" test "$rc" = 11
  check "integridad ($scenario): no se creó ningún contenedor" test "$(calls 'proot-distro install')" = 0
  check "integridad ($scenario): no queda nada" untouched
done
new_phone two-members
export FAKE_ASSET=$fixture/asset-two.tar.gz
rc=$(run_install yes)
# The size and hash pins do not match this archive either, so it fails integrity before layout.
check 'archivo con dos miembros: se rechaza' test "$rc" = 11 -o "$rc" = 12
check 'archivo con dos miembros: no queda nada' untouched

# ---- 3. failures after the container exists clean up after themselves --------------------------------
new_phone install-fails; export FAKE_PD_INSTALL_FAIL=1
rc=$(run_install yes)
check 'falla la imagen: código 13' test "$rc" = 13
check 'falla la imagen: no queda nada' untouched

new_phone provision-fails; export FAKE_PD_PROVISION_FAIL=1
rc=$(run_install yes)
check 'falla la configuración: código 14' test "$rc" = 14
check 'falla la configuración: retira el contenedor creado' has_call 'proot-distro remove --quiet oc-termux'
check 'falla la configuración: no queda nada' untouched

new_phone selftest-fails; export FAKE_PD_SELFTEST_FAIL=1
rc=$(run_install yes)
check 'falla la autoprueba: código 15' test "$rc" = 15
check 'falla la autoprueba: no queda nada' untouched

new_phone python-fails; export FAKE_PY_FAIL=1
rc=$(run_install yes)
check 'Python o sus bibliotecas no funcionan: código 15' test "$rc" = 15
check 'Python o sus bibliotecas no funcionan: dice qué falta y no queda nada' bash -c "grep -Fq 'ModuleNotFoundError' '$phone/err'" 
check 'Python o sus bibliotecas no funcionan: no queda nada' untouched

new_phone wheel-tampered; export FAKE_WHEEL=$fixture/wheel-tampered.whl
rc=$(run_install yes)
check 'rueda de PowerPoint alterada: código 11' test "$rc" = 11
check 'rueda de PowerPoint alterada: no se creó el contenedor' test "$(calls 'proot-distro install')" = 0
check 'rueda de PowerPoint alterada: no queda nada' untouched

new_phone wrong-version; export FAKE_VERSION='opencode v9.9.9'
rc=$(run_install yes)
check 'versión inesperada: código 15' test "$rc" = 15
check 'versión inesperada: no queda nada' untouched

# ---- 3b. interrupted installs: a signal cleans up, a kill is recovered on the next run ---------------
new_phone term-signal; export FAKE_PD_PROVISION_SLEEP=3
( load; oc_local_install yes ) > "$phone/out" 2> "$phone/err" &
pid=$!
for _ in $(seq 1 150); do [[ -d $phone/prefix/var/lib/proot-distro/containers/oc-termux ]] && break; sleep 0.1; done
marker_seen=0; [[ -f $phone/home/.local/share/oc-termux/install.in-progress ]] && marker_seen=1
kill -TERM "$pid" 2>/dev/null
wait "$pid"; rc=$?
check 'durante la instalación real existe la marca de «en curso»' test "$marker_seen" = 1
check 'señal TERM durante la instalación: código 143' test "$rc" = 143
check 'señal TERM: retira contenedor, marca y carpeta temporal' untouched
check 'señal TERM: no queda la marca de instalación' test ! -e "$phone/home/.local/share/oc-termux/install.in-progress"

new_phone hup-signal; export FAKE_PD_PROVISION_SLEEP=3
( load; oc_local_install yes ) > "$phone/out" 2> "$phone/err" &
pid=$!
for _ in $(seq 1 150); do [[ -d $phone/prefix/var/lib/proot-distro/containers/oc-termux ]] && break; sleep 0.1; done
kill -HUP "$pid" 2>/dev/null
wait "$pid"; rc=$?
check 'cierre de sesión (HUP): código 129 y sin restos' test "$rc" = 129 -a ! -e "$phone/prefix/var/lib/proot-distro/containers/oc-termux"

# A real SIGKILL cannot be trapped: whatever it leaves must be recognized and cleaned by the next run.
new_phone real-kill; export FAKE_PD_PROVISION_SLEEP=4
( load; oc_local_install yes ) > "$phone/out" 2> "$phone/err" &
pid=$!
for _ in $(seq 1 150); do [[ -d $phone/prefix/var/lib/proot-distro/containers/oc-termux ]] && break; sleep 0.1; done
kill -KILL "$pid" 2>/dev/null
wait "$pid" 2>/dev/null
sleep 5
oc_root=$phone/home/.local/share/oc-termux
check 'SIGKILL real: deja contenedor y marca para recuperar' bash -c "[[ -d '$phone/prefix/var/lib/proot-distro/containers/oc-termux' && -f '$oc_root/install.in-progress' ]]"
unset FAKE_PD_PROVISION_SLEEP
: > "$phone/log"
rc=$(run_install yes)
check 'SIGKILL real: la siguiente ejecución recupera y termina bien' test "$rc" = 0
check 'SIGKILL real: retiró solo su contenedor antes de reinstalar' bash -c "grep -n 'proot-distro remove\|proot-distro install' '$phone/log' | head -2 | tr '\n' ' ' | grep -q 'remove.*install'"
check 'SIGKILL real: queda una instalación completa' bash -c "[[ -f '$oc_root/local.receipt' && ! -e '$oc_root/install.in-progress' && -x '$phone/prefix/bin/oc-termux' ]]"

# Simulates a SIGKILL: the marker, a half-made container (with our image) and a staging folder remain.
new_phone killed
oc_root=$phone/home/.local/share/oc-termux
mkdir -p "$oc_root/staging" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs"
printf 'container=oc-termux\nimage=%s\n' "$image" > "$oc_root/install.in-progress"
printf '%s\n' "$image" > "$phone/prefix/var/lib/proot-distro/containers/oc-termux/manifest.json"
printf 'resto\n' > "$oc_root/staging/opencode"
rc=$(run_install yes)
check 'tras una instalación matada: la siguiente termina bien' test "$rc" = 0
check 'tras una instalación matada: retiró solo su contenedor y reinstaló' bash -c "grep -n 'proot-distro remove\|proot-distro install' '$phone/log' | head -2 | tr '\n' ' ' | grep -q 'remove.*install'"
check 'tras una instalación matada: no queda la marca' test ! -e "$oc_root/install.in-progress"

new_phone killed-half
oc_root=$phone/home/.local/share/oc-termux
mkdir -p "$oc_root/staging" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs"
printf 'container=oc-termux\n' > "$oc_root/install.in-progress"
rc=$(run_install yes)
check 'contenedor a medias sin manifiesto (matada a mitad de install): se recupera' test "$rc" = 0

new_phone killed-marker-only
oc_root=$phone/home/.local/share/oc-termux
mkdir -p "$oc_root/staging"
printf 'container=oc-termux\n' > "$oc_root/install.in-progress"
rc=$(run_install yes)
check 'solo marca y carpeta temporal: se recupera' test "$rc" = 0

new_phone stale-marker-foreign
oc_root=$phone/home/.local/share/oc-termux
mkdir -p "$oc_root" "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs"
printf 'container=oc-termux\n' > "$oc_root/install.in-progress"
printf '{"image":"ubuntu:24.04"}\n' > "$phone/prefix/var/lib/proot-distro/containers/oc-termux/manifest.json"
printf 'ajeno\n' > "$phone/prefix/var/lib/proot-distro/containers/oc-termux/marker"
rc=$(run_install yes)
check 'marca vieja con un contenedor que no es nuestro: código 5' test "$rc" = 5
check 'marca vieja con contenedor ajeno: no lo borra' bash -c "! grep -Eq 'proot-distro (install|remove)' '$phone/log' && grep -Fxq ajeno '$phone/prefix/var/lib/proot-distro/containers/oc-termux/marker'"

# ---- 4. never touches what is not ours -----------------------------------------------------------
new_phone foreign-container
mkdir -p "$phone/prefix/var/lib/proot-distro/containers/oc-termux/rootfs"
printf 'ajeno\n' > "$phone/prefix/var/lib/proot-distro/containers/oc-termux/marker"
rc=$(run_install yes)
check 'contenedor ajeno: código 5' test "$rc" = 5
check 'contenedor ajeno: no instala ni borra' bash -c "! grep -Eq 'proot-distro (install|remove)' '$phone/log'"
check 'contenedor ajeno: su contenido sigue intacto' grep -Fxq ajeno "$phone/prefix/var/lib/proot-distro/containers/oc-termux/marker"

new_phone foreign-entry
printf '#!/bin/sh\necho ajeno\n' > "$phone/prefix/bin/oc-termux"
rc=$(run_install yes)
check 'comando ajeno: código 5' test "$rc" = 5
check 'comando ajeno: sigue intacto' grep -Fq 'echo ajeno' "$phone/prefix/bin/oc-termux"
check 'comando ajeno: no descargó nada' test "$(calls curl)" = 0

new_phone twice
rc=$(run_install yes)
check 'segunda instalación: la primera termina bien' test "$rc" = 0
: > "$phone/log"
rc=$(run_install yes)
check 'segunda instalación: código 6 y sin cambios' test "$rc" = 6 -a "$(calls curl)" = 0

# ---- 5. gates: phone profile, consent, space, tools ---------------------------------------------------
new_phone gate-abi
rc=$( ( load; oc_profile=ERR_ABI; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'perfil ERR_ABI: código 3 sin cambios' test "$rc" = 3 -a "$(calls curl)" = 0
rc=$( ( load; oc_profile=ERR_HOST; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'perfil ERR_HOST: código 3' test "$rc" = 3
rc=$( ( load; oc_profile=ERR_PROFILE; oc_origin=play; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'Termux de Google Play: código 3' test "$rc" = 3
rc=$( ( load; oc_profile=ERR_PROFILE; oc_origin=fdroid; oc_api=36; oc_page_size=16384; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'API y página no validadas: instala con aviso' test "$rc" = 0
check 'API y página no validadas: el aviso nombra ambas' bash -c "grep -Fq 'API 36' '$phone/out' && grep -Fq 'página 16384' '$phone/out'"

# The phone of the first real user: unknown Termux channel, Android 16, 4 KiB pages.
new_phone unknown-channel
rc=$( ( load; oc_profile=ERR_PROFILE; oc_origin=unknown; oc_api=36; oc_page_size=4096; TERMUX_APK_RELEASE=''; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'canal desconocido, API 36 y página 4096: instala con avisos' test "$rc" = 0
check 'canal desconocido: avisa del canal y de la API' bash -c "grep -Fq 'No se pudo identificar el canal' '$phone/out' && grep -Fq 'API 36' '$phone/out'"
check 'canal desconocido: no avisa de la página' bash -c "! grep -Fq 'página' '$phone/out'"
new_phone odd-channel
rc=$( ( load; oc_profile=ERR_PROFILE; oc_origin=unknown; TERMUX_APK_RELEASE='RARO VALOR'; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'canal con valor raro: lo muestra tal cual en el aviso' bash -c "test '$rc' = 0 && grep -Fq 'TERMUX_APK_RELEASE=RARO\\ VALOR' '$phone/out'"
new_phone unknown-bad-abi
rc=$( ( load; oc_profile=ERR_PROFILE; oc_origin=unknown; oc_packages=arm; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'canal desconocido con ABI incorrecta: código 3 sin cambios' test "$rc" = 3 -a "$(calls curl)" = 0

new_phone no-consent
rc=$( ( load; oc_local_install no ) > "$phone/out" 2> "$phone/err" < /dev/null; echo $? )
check 'sin confirmar y sin terminal: código 7 sin cambios' test "$rc" = 7 -a "$(calls curl)" = 0
check 'sin confirmar: no crea nada' untouched

new_phone low-space
rc=$( ( load; oc_free_kib=10; oc_pin_free_kib=1000; oc_local_pins() { oc_pin_free_kib=1000; }; oc_local_install yes ) > "$phone/out" 2> "$phone/err"; echo $? )
check 'poco espacio: código 4 sin cambios' test "$rc" = 4 -a "$(calls curl)" = 0

new_phone old-proot-distro; export FAKE_PD_VERSION=5.9.0
rc=$(run_install yes)
check 'PRoot-Distro distinto: código 4 sin instalar' test "$rc" = 4 -a "$(calls 'proot-distro install')" = 0
check 'PRoot-Distro viejo con versión buena disponible: sugiere pkg install' bash -c "grep -Fq 'Tienes PRoot-Distro 5.9.0' '$phone/err' && grep -Fq 'pkg install proot-distro, y repite' '$phone/err'"

# The first real phone: its repository only offers proot-distro 5.3.0 (termux.net mirror).
new_phone stale-repo-installed; export FAKE_PD_VERSION=5.3.0 FAKE_CANDIDATE=5.3.0
rc=$(run_install yes)
check 'repositorio desactualizado con 5.3.0 instalada: código 4 sin instalar' test "$rc" = 4 -a "$(calls 'proot-distro install')" = 0
check 'repositorio desactualizado: explica la versión y manda a termux-change-repo' bash -c "grep -Fq 'Tienes PRoot-Distro 5.3.0' '$phone/err' && grep -Fq 'ofrece proot-distro 5.3.0' '$phone/err' && grep -Fq 'termux-change-repo' '$phone/err'"
check 'repositorio desactualizado: no descargó nada' test "$(calls curl)" = 0

new_phone stale-repo-missing
rm -f -- "$phone/prefix/bin/proot" "$phone/prefix/bin/proot-distro"; export FAKE_CANDIDATE=5.3.0
rc=$(run_install yes)
check 'repositorio desactualizado y sin proot-distro: código 4' test "$rc" = 4
check 'repositorio desactualizado y sin proot-distro: no instala ningún paquete' bash -c "! grep -Fq 'install -y' '$phone/log'"
check 'repositorio desactualizado y sin proot-distro: indica cómo arreglarlo' bash -c "grep -Fq 'termux-change-repo' '$phone/err' && grep -Fq 'No cambié nada' '$phone/err'"

new_phone only-proot-missing
rm -f -- "$phone/prefix/bin/proot"; export FAKE_CANDIDATE=9.9.9
rc=$(run_install yes)
check 'falta solo proot y proot-distro ya es buena: no se bloquea por el candidato' test "$rc" = 0

new_phone apt-ok
rm -f -- "$phone/prefix/bin/proot" "$phone/prefix/bin/proot-distro"
rc=$(run_install yes)
check 'faltan proot y proot-distro: los instala con apt y sigue' test "$rc" = 0
check 'faltan proot y proot-distro: simuló antes de instalar' bash -c "grep -n '^apt-get' '$phone/log' | head -2 | tail -1 | grep -Fq 'install -y'"

new_phone apt-upgrade
rm -f -- "$phone/prefix/bin/proot" "$phone/prefix/bin/proot-distro"; export FAKE_APT=upgrade
rc=$(run_install yes)
check 'apt exige actualizar otros paquetes: código 4' test "$rc" = 4
check 'apt exige actualizar otros paquetes: no instaló nada' bash -c "! grep -Fq 'install -y' '$phone/log'"

printf 'RESUMEN fallos=%s\n' "$failures"
(( failures == 0 ))
