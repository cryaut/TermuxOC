#!/bin/sh
# System package installs for the container, run as the emulated root by `oc-termux pkg`.
# OpenCode never runs this: it has no privileges and cannot start a root session. A person types
# `oc-termux pkg NAME` in Termux, reads the plan and confirms.
#
#   oc-termux-pkg plan    NAME...   refresh the Debian indexes and print what would change
#   oc-termux-pkg install NAME...   install the named packages and nothing else
set -eu

mode=${1-}
[ "$#" -ge 2 ] || { printf '%s\n' 'Uso: oc-termux-pkg plan|install PAQUETE...' >&2; exit 2; }
shift
[ "$#" -le 20 ] || { printf '%s\n' 'Demasiados paquetes (máximo 20).' >&2; exit 2; }

for name in "$@"; do
    case $name in
        ''|[!a-z0-9]*|*-|*[!a-z0-9+.-]*) printf 'Nombre de paquete no válido: %s\n' "$name" >&2; exit 2 ;;
    esac
    [ "${#name}" -le 64 ] || { printf 'Nombre de paquete demasiado largo: %s\n' "$name" >&2; exit 2; }
done

export DEBIAN_FRONTEND=noninteractive
apt_options='-o APT::Sandbox::User=root'

case $mode in
    plan)
        # shellcheck disable=SC2086
        apt-get $apt_options update >/dev/null
        # shellcheck disable=SC2086
        apt-get $apt_options -s install --no-install-recommends "$@"
        ;;
    install)
        # shellcheck disable=SC2086
        apt-get $apt_options install -y --no-install-recommends --no-remove "$@"
        apt-get clean
        rm -rf /var/lib/apt/lists/*
        ;;
    *)
        printf '%s\n' 'Modo desconocido. Usa plan o install.' >&2
        exit 2
        ;;
esac
