#!/bin/sh
# Provisions a fresh Debian container for the supervised OpenCode profile.
# Runs inside the container as the emulated root, started by install/local.sh through
# `proot-distro login`. It mirrors the RUN and COPY steps of guest/Dockerfile and adds Python
# with the libraries that produce documents.
# Inputs are staged in /tmp by `proot-distro copy` and are removed at the end.
set -eu
umask 022

stage=/tmp
wheel=python_pptx-1.0.2-py3-none-any.whl
for file in oc-opencode oc-lab-entrypoint.sh oc-supervised-env.sh oc-supervised-config.json oc-environment.md oc-pkg-helper.sh oc-preview.py "$wheel"; do
    [ -s "$stage/$file" ] || { printf 'Falta %s\n' "$stage/$file" >&2; exit 2; }
done

export DEBIAN_FRONTEND=noninteractive
# The emulated root cannot really switch to the apt sandbox user, so download as root.
apt-get -o APT::Sandbox::User=root update
# Every package comes from Debian, whose archive signatures apt verifies. python-pptx is the only
# exception and is installed from a wheel that the phone checked against a pinned SHA-256.
apt-get -o APT::Sandbox::User=root install -y --no-install-recommends \
    ca-certificates git ripgrep \
    python3 python3-pip python3-venv \
    python3-reportlab python3-fpdf python3-docx python3-openpyxl python3-xlsxwriter \
    python3-lxml python3-pil python3-typing-extensions \
    python3-flask python3-requests python3-jinja2 python3-markdown \
    fonts-dejavu-core

# python-pptx: pure-Python wheel, no dependency resolution, no network.
python3 -m pip install --no-index --no-deps --break-system-packages --root-user-action=ignore \
    "$stage/$wheel"

install -d -m 0755 /usr/local/share/oc-termux /usr/local/libexec /usr/local/bin /workspace /etc/opencode /oc-termux-state
dpkg-query -W -f='${Package}\t${Version}\t${Architecture}\n' | LC_ALL=C sort > /usr/local/share/oc-termux/packages.tsv

getent group 10001 >/dev/null || groupadd --gid 10001 oc-termux
getent passwd 10001 >/dev/null || useradd --uid 10001 --gid 10001 --create-home --no-log-init --shell /bin/bash oc-termux
chmod 0700 /home/oc-termux

install -m 0555 "$stage/oc-opencode" /usr/local/bin/opencode
install -m 0555 "$stage/oc-lab-entrypoint.sh" /usr/local/libexec/oc-termux-lab
install -m 0444 "$stage/oc-supervised-env.sh" /usr/local/libexec/oc-termux-supervised
install -m 0444 "$stage/oc-supervised-config.json" /etc/opencode/opencode.json
install -m 0444 "$stage/oc-environment.md" /etc/opencode/environment.md
install -m 0500 "$stage/oc-pkg-helper.sh" /usr/local/libexec/oc-termux-pkg
install -m 0444 "$stage/oc-preview.py" /usr/local/libexec/oc-termux-preview.py

rm -f -- "$stage/oc-opencode" "$stage/oc-lab-entrypoint.sh" "$stage/oc-supervised-env.sh" \
    "$stage/oc-supervised-config.json" "$stage/oc-environment.md" "$stage/oc-pkg-helper.sh" "$stage/oc-preview.py" "$stage/$wheel"
apt-get clean
rm -rf /var/lib/apt/lists/*
printf '%s\n' 'provision=OK'
