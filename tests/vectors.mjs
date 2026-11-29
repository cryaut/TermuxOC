// Each option has independently authored expected behavior for its axis.
export const VERSION = "2026-11-26.1";

function axis(field, values) {
  return values.map(([value, rejection = null]) => ({ field, value, rejection }));
}

function* product(axes, prefix = []) {
  if (axes.length === 0) {
    yield prefix;
    return;
  }
  for (const option of axes[0]) {
    yield* product(axes.slice(1), [...prefix, option]);
  }
}

function* validation(family, axes) {
  let index = 0;
  for (const options of product(axes)) {
    const input = Object.fromEntries(options.map(({ field, value }) => [field, value]));
    const status = options.find(({ rejection }) => rejection)?.rejection ?? "OK";
    yield { id: family + "-" + ++index, family, input, expected: { status } };
  }
}

const projects = "/data/data/com.termux/files/home/projects";
const baseURL = "https://downloads.example.invalid/v2.4.2/arm64.tar.gz";
const trustedDigest = "2".repeat(64);

function* transactions() {
  const preparation = [
    "ready", "fetch", "verify", "disk", "unpack", "smoke", "journal",
  ];
  const interrupts = [
    "none", "before-lock", "after-lock", "before-stage", "before-commit", "after-commit",
  ];
  const existing = ["empty", "owned", "foreign", "corrupt"];
  const targets = ["same", "new-compatible", "new-isolated"];
  const resultNames = {
    fetch: "ERR_FETCH", verify: "ERR_INTEGRITY", disk: "ERR_DISK",
    unpack: "ERR_UNPACK", smoke: "ERR_SMOKE", journal: "ERR_JOURNAL",
  };
  let index = 0;
  for (const [operation, status, target, lock, consent, failure, interrupt] of product([
    ["install", "update", "rollback", "uninstall"],
    existing,
    targets,
    ["free", "busy"],
    [false, true],
    preparation,
    interrupts,
  ])) {
    const current = status === "empty" ? null : status;
    const previous = status === "owned" ? "known-good" : null;
    const resultByPrecedence = [
      [interrupt === "before-lock", "ERR_INTERRUPTED"],
      [lock === "busy", "ERR_BUSY"],
      [interrupt === "after-lock", "ERR_INTERRUPTED"],
      [status === "foreign" || status === "corrupt", "ERR_OWNERSHIP"],
      [status === "empty" && ["update", "rollback"].includes(operation), "ERR_NO_SLOT"],
      [status === "empty" && operation === "uninstall", "NOOP"],
      [status === "owned" && operation === "install" && target === "same", "NOOP"],
      [!consent, "ERR_DECLINED"],
      [interrupt === "before-stage", "ERR_INTERRUPTED"],
      [failure !== "ready", resultNames[failure]],
      [interrupt === "before-commit", "ERR_INTERRUPTED"],
    ];
    const blocked = resultByPrecedence.find(([applies]) => applies)?.[1];
    const replacements = {
      install: ["candidate", current], update: ["candidate", current],
      rollback: [previous, current], uninstall: [null, current],
    };
    const [active, prior] = blocked ? [current, previous] : replacements[operation];
    const outcome = blocked ?? (interrupt === "after-commit" ? "COMMITTED_RECOVER" : "OK");
    const isolated = !blocked && ["install", "update"].includes(operation)
      && target === "new-isolated";

    yield {
      id: "transaction-" + ++index,
      family: "transaction",
      input: { operation, state: status, target, lock, consent, failure, interrupt },
      expected: { status: outcome, active, previous: prior, userFiles: "unchanged", isolated },
    };
  }
}

export function* vectors() {
  yield* validation("platform", [
    axis("platform", [["android"], ["linux", "ERR_HOST"], ["windows", "ERR_HOST"]]),
    axis("uid", [[10123], [0, "ERR_UID"]]),
    axis("origin", [["fdroid"], ["github", "ERR_PROFILE"], ["play", "ERR_PROFILE"], ["unknown", "ERR_PROFILE"]]),
    axis("kernelArch", [["aarch64"], ["x86_64", "ERR_ABI"], ["armv7l", "ERR_ABI"]]),
    axis("androidAbi", [["arm64-v8a"], ["armeabi-v7a", "ERR_ABI"], ["x86_64", "ERR_ABI"]]),
    axis("userland", [["aarch64"], ["arm", "ERR_ABI"], ["unknown", "ERR_ABI"]]),
    axis("api", [[34], [35], [33, "ERR_PROFILE"], [36, "ERR_PROFILE"]]),
    axis("pageSize", [[4096], [16384, "ERR_PROFILE"]]),
  ]);

  yield* validation("workspace", [
    axis("root", [[projects], ["/sdcard", "ERR_ROOT"], ["/", "ERR_ROOT"]]),
    axis("path", [
      [projects + "/repo"], [projects + "/mi sitio/docs"], [projects + "/café/日本"],
      [projects + "/docs/ejemplo.txt"], [projects + "/--repo"],
      [projects, "ERR_PATH"], [projects + "-otro/repo", "ERR_PATH"],
      [projects + "/../señuelo", "ERR_PATH"], [projects + "/a/./b", "ERR_PATH"],
      [projects + "/a/..", "ERR_PATH"], [projects + "/.ssh/key", "ERR_PATH"],
      [projects + "/.config", "ERR_PATH"], [projects + "/a:b", "ERR_PATH"],
      [projects + "/a\nb", "ERR_PATH"], [projects + "/a\\b", "ERR_PATH"],
      [projects + "//sub", "ERR_PATH"], [projects + "/r/", "ERR_PATH"],
      ["/sdcard/Download", "ERR_PATH"], ["repo", "ERR_PATH"], ["", "ERR_PATH"],
    ]),
    axis("directory", [[true], [false, "ERR_TYPE"]]),
    axis("linkInPath", [[false], [true, "ERR_LINK"]]),
    axis("sameIdentity", [[true], [false, "ERR_CHANGED"]]),
  ]);

  yield* validation("manifest", [
    axis("schema", [[1], [2, "ERR_SCHEMA"], ["1", "ERR_SCHEMA"]]),
    axis("signature", [[true], [false, "ERR_SIGNATURE"]]),
    axis("url", [
      [baseURL], [baseURL.replace("https:", "http:"), "ERR_ORIGIN"],
      [baseURL.replace("v2.4.2", "latest"), "ERR_ORIGIN"],
      [baseURL.replace("example.invalid", "unknown.invalid"), "ERR_ORIGIN"],
      [baseURL + "?mirror=1", "ERR_ORIGIN"],
    ]),
    axis("abi", [["aarch64"], ["arm", "ERR_ABI"], ["x86_64", "ERR_ABI"]]),
    axis("size", [[1], [1024], [0, "ERR_SIZE"], [1025, "ERR_SIZE"]]),
    axis("digest", [
      [trustedDigest], ["2".repeat(63), "ERR_DIGEST"],
      ["3".repeat(64), "ERR_DIGEST"], ["Z".repeat(64), "ERR_DIGEST"],
    ]),
  ]);

  yield* validation("archive", [
    axis("path", [
      ["opencode"], ["LICENSE"], ["./opencode", "ERR_ENTRY"],
      ["../canario", "ERR_ENTRY"], ["/canario", "ERR_ENTRY"],
      ["a\\opencode", "ERR_ENTRY"], ["nested/opencode", "ERR_ENTRY"],
    ]),
    axis("kind", [
      ["file"], ["directory", "ERR_KIND"], ["hardlink", "ERR_KIND"],
      ["symlink", "ERR_KIND"], ["fifo", "ERR_KIND"], ["device", "ERR_KIND"],
    ]),
    axis("duplicate", [[false], [true, "ERR_DUPLICATE"]]),
    axis("size", [[1], [1024], [-1, "ERR_SIZE"], [1025, "ERR_SIZE"]]),
    axis("extractedBytes", [[2048], [2049, "ERR_QUOTA"]]),
    axis("entries", [[2], [3, "ERR_QUOTA"]]),
  ]);

  yield* transactions();
}
