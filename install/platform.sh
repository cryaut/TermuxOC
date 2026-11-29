#!/usr/bin/env bash

# Evaluates the initial laboratory matrix.
oc_platform_status() {
  local host=$1 uid=$2 origin=$3 kernel=$4 abi=$5 packages=$6 process=$7
  local api=$8 page_size=$9

  if [[ $host != android ]]; then
    printf '%s\n' ERR_HOST
  elif [[ ! $uid =~ ^[1-9][0-9]*$ ]]; then
    printf '%s\n' ERR_UID
  elif [[ $origin != fdroid ]]; then
    printf '%s\n' ERR_PROFILE
  elif [[ $kernel != aarch64 || $abi != arm64-v8a || $packages != aarch64 || $process != aarch64 ]]; then
    printf '%s\n' ERR_ABI
  elif [[ ( $api != 34 && $api != 35 ) || $page_size != 4096 ]]; then
    printf '%s\n' ERR_PROFILE
  else
    printf '%s\n' OK
  fi
}

oc_probe_platform() {
  local expected_prefix=/data/data/com.termux/files/usr
  local expected_home=/data/data/com.termux/files/home
  local header disk
  local -a bytes=()

  oc_host=unsupported
  oc_origin=unknown
  oc_profile=ERR_HOST
  oc_home=
  oc_prefix=
  oc_kernel=unknown
  oc_android_abi=unknown
  oc_packages=unknown
  oc_process=unknown
  oc_api=unknown
  oc_page_size=unknown
  oc_free_kib=unknown
  oc_dependencies=()
  [[ -x /system/bin/getprop && -x /system/bin/uname ]] || return 0
  [[ $(/system/bin/uname -s 2>/dev/null) == Linux ]] || return 0
  oc_host=android
  local uid=$EUID ownership
  if [[ $uid == 0 ]]; then
    oc_profile=ERR_UID
    return 0
  fi

  # Accept the standard private paths, including Android's canonical alias.
  if [[ ${PREFIX-} != "$expected_prefix" || ${HOME-} != "$expected_home" ]] ||
     [[ ! -x $expected_prefix/bin/realpath || ! -x $expected_prefix/bin/stat ]] ||
     [[ ! -x $expected_prefix/bin/od || ! -x $expected_prefix/bin/dpkg ]] ||
     [[ ! -x $expected_prefix/bin/apt-get ]]; then
    oc_profile=ERR_PATHS
    return 0
  fi

  oc_prefix=$("$expected_prefix/bin/realpath" -e -- "$expected_prefix" 2>/dev/null) || oc_prefix=
  oc_home=$("$expected_prefix/bin/realpath" -e -- "$expected_home" 2>/dev/null) || oc_home=
  ownership=$("$expected_prefix/bin/stat" -c '%u' -- "$oc_home" "$oc_prefix" 2>/dev/null) || ownership=
  if [[ $oc_prefix:$oc_home != "$expected_prefix:$expected_home" &&
        $oc_prefix:$oc_home != /data/user/0/com.termux/files/usr:/data/user/0/com.termux/files/home ]] ||
     [[ $ownership != "$uid"$'\n'"$uid" ]]; then
    oc_profile=ERR_PATHS
    return 0
  fi

  case ${TERMUX_APK_RELEASE-} in
    F_DROID) oc_origin=fdroid ;;
    GITHUB) oc_origin=github ;;
    GOOGLE_PLAY_STORE) oc_origin=play ;;
  esac
  oc_kernel=$(/system/bin/uname -m 2>/dev/null) || oc_kernel=unknown
  oc_android_abi=$(/system/bin/getprop ro.product.cpu.abi 2>/dev/null) || oc_android_abi=unknown
  local supported_abis
  supported_abis=$(/system/bin/getprop ro.product.cpu.abilist 2>/dev/null) || supported_abis=
  if [[ -z $oc_android_abi || ,$supported_abis, != *,"$oc_android_abi",* ]]; then
    oc_android_abi=unknown
  fi
  oc_api=$(/system/bin/getprop ro.build.version.sdk 2>/dev/null) || oc_api=unknown
  oc_page_size=$(/system/bin/getconf PAGE_SIZE 2>/dev/null) ||
    oc_page_size=$(/system/bin/getconf PAGESIZE 2>/dev/null) || oc_page_size=unknown
  oc_packages=$("$oc_prefix/bin/dpkg" --print-architecture 2>/dev/null) || oc_packages=unknown
  if header=$("$oc_prefix/bin/od" -An -v -tx1 -N20 "/proc/$$/exe" 2>/dev/null); then
    read -r -a bytes <<< "${header//$'\n'/ }"
    if [[ ${bytes[*]:0:6} == '7f 45 4c 46 02 01' ]]; then
      case ${bytes[*]:18:2} in
        'b7 00') oc_process=aarch64 ;;
        '3e 00') oc_process=x86_64 ;;
      esac
    fi
  fi

  local tool
  for tool in proot proot-distro flock; do
    if [[ ! -x $oc_prefix/bin/$tool ]]; then
      oc_dependencies+=("$tool")
    fi
  done
  if disk=$(LC_ALL=C "$oc_prefix/bin/df" -Pk -- "$oc_home" 2>/dev/null); then
    local available
    read -r _ _ _ available _ _ <<< "${disk##*$'\n'}"
    if [[ $available =~ ^[0-9]+$ ]]; then
      oc_free_kib=$available
    fi
  fi

  oc_profile=$(oc_platform_status "$oc_host" "$uid" "$oc_origin" "$oc_kernel" "$oc_android_abi" \
    "$oc_packages" "$oc_process" "$oc_api" "$oc_page_size")
}
