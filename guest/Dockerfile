ARG DEBIAN_IMAGE
FROM ${DEBIAN_IMAGE}

COPY debian.sources /etc/apt/sources.list.d/debian.sources
COPY inrelease.sha256 /tmp/inrelease.sha256
RUN --mount=type=secret,id=snapshot_ca,mode=0444,required=true \
    set -eu; \
    apt-get -o Acquire::https::CaInfo=/run/secrets/snapshot_ca update --error-on=any; \
    (cd /var/lib/apt/lists && sha256sum -c /tmp/inrelease.sha256); \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::https::CaInfo=/run/secrets/snapshot_ca \
        install -y --no-install-recommends ca-certificates git ripgrep; \
    install -d -m 0755 /usr/local/share/oc-termux /usr/local/libexec /workspace /etc/opencode /oc-termux-state; \
    dpkg-query -W -f='${Package}\t${Version}\t${Architecture}\n' > /tmp/packages.tsv; \
    LC_ALL=C sort /tmp/packages.tsv > /usr/local/share/oc-termux/packages.tsv; \
    rm -f /tmp/inrelease.sha256 /tmp/packages.tsv; \
    rm -rf /var/lib/apt/lists/*; \
    groupadd --gid 10001 oc-termux; \
    useradd --uid 10001 --gid 10001 --create-home --no-log-init --shell /bin/bash oc-termux; \
    chmod 0700 /home/oc-termux

COPY --chmod=0555 opencode /usr/local/bin/opencode
COPY --chmod=0555 lab-entrypoint.sh /usr/local/libexec/oc-termux-lab
COPY --chmod=0444 supervised-env.sh /usr/local/libexec/oc-termux-supervised
COPY --chmod=0444 supervised-config.json /etc/opencode/opencode.json

ENV HOME=/home/oc-termux
USER 10001:10001
WORKDIR /workspace
ENTRYPOINT ["/usr/local/libexec/oc-termux-lab"]
CMD ["--self-test"]
