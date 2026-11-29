#!/bin/sh

oc_supervised_exec() {
    state_root=/oc-termux-state
    policy=/etc/opencode/opencode.json
    uid=$(id -u)
    if [ "$uid" -eq 0 ] || [ "$(pwd -P)" != /workspace ] ||
        [ -L "$state_root" ] || [ ! -d "$state_root" ] ||
        [ ! -f "$state_root/.termuxoc-state" ] || [ -L "$state_root/.termuxoc-state" ] ||
        [ -L "$policy" ] || [ ! -s "$policy" ]; then
        printf '%s\n' 'ERR_SUPERVISED_ENV' >&2
        return 4
    fi
    # PRoot may report host-owned files with the emulated uid or with the real Termux uid.
    # The private state must be mode 700 and owned by either that uid or by the owner of the
    # project bind, which the Termux side already validated. Anything else fails closed.
    project_owner=$(stat -c '%u' -- /workspace) || project_owner=
    case $project_owner in
        ''|*[!0-9]*) printf '%s\n' 'ERR_SUPERVISED_ENV' >&2; return 4 ;;
    esac
    case $(stat -c '%u:%a' -- "$state_root") in
        "$uid:700"|"$project_owner:700") ;;
        *) printf '%s\n' 'ERR_SUPERVISED_ENV' >&2; return 4 ;;
    esac

    umask 077
    for folder in home config data cache state tmp; do
        target=$state_root/$folder
        if [ ! -e "$target" ] && [ ! -L "$target" ]; then
            mkdir -m 0700 -- "$target" || [ -d "$target" ] || return 4
        fi
        if [ -L "$target" ] || [ ! -d "$target" ]; then
            printf '%s\n' 'ERR_SUPERVISED_ENV' >&2
            return 4
        fi
        case $(stat -c '%u:%a' -- "$target") in
            "$uid:700"|"$project_owner:700") ;;
            *) printf '%s\n' 'ERR_SUPERVISED_ENV' >&2; return 4 ;;
        esac
    done

    terminal=${TERM-xterm-256color}
    case $terminal in
        ''|*[!A-Za-z0-9_.+-]*) terminal=xterm-256color ;;
    esac
    exec /usr/bin/env -i \
        PATH=/usr/local/bin:/usr/bin:/bin SHELL=/bin/sh TERM="$terminal" LANG=C.UTF-8 \
        HOME="$state_root/home" XDG_CONFIG_HOME="$state_root/config" \
        XDG_DATA_HOME="$state_root/data" XDG_CACHE_HOME="$state_root/cache" \
        XDG_STATE_HOME="$state_root/state" TMPDIR="$state_root/tmp" \
        OPENCODE_DISABLE_PROJECT_CONFIG=1 OPENCODE_DISABLE_CLAUDE_CODE=1 \
        PIP_ONLY_BINARY=:all: PIP_REQUIRE_VIRTUALENV=true PIP_NO_INPUT=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
        PYTHONPYCACHEPREFIX="$state_root/cache/pycache" \
        GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_COUNT=2 \
        GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=false \
        GIT_CONFIG_KEY_1=core.hooksPath GIT_CONFIG_VALUE_1=/dev/null \
        /usr/local/bin/opencode "$@"
}
