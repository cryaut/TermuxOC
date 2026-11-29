// Pure contract model. This module never reads the filesystem or invokes an installer.
const PROJECTS = "/data/data/com.termux/files/home/projects";
const FIXTURE_ASSET = "https://downloads.example.invalid/v2.4.2/arm64.tar.gz";

function platform(input) {
  if (input.platform !== "android") return "ERR_HOST";
  if (input.uid === 0) return "ERR_UID";
  if (input.origin !== "fdroid") return "ERR_PROFILE";
  const arm64 = input.kernelArch === "aarch64" && input.androidAbi === "arm64-v8a"
    && input.userland === "aarch64";
  if (!arm64) return "ERR_ABI";
  return [34, 35].includes(input.api) && input.pageSize === 4096 ? "OK" : "ERR_PROFILE";
}

function workspace(input) {
  if (input.root !== PROJECTS) return "ERR_ROOT";
  const prefix = input.root + "/";
  const forbiddenSegments = ["", ".", "..", ".ssh", ".config"];
  if (!input.path.startsWith(prefix) || /[:\\\u0000-\u001f\u007f]/u.test(input.path)) {
    return "ERR_PATH";
  }
  if (input.path.slice(prefix.length).split("/").some((part) => forbiddenSegments.includes(part))) {
    return "ERR_PATH";
  }
  if (!input.directory) return "ERR_TYPE";
  if (input.linkInPath) return "ERR_LINK";
  return input.sameIdentity ? "OK" : "ERR_CHANGED";
}

function manifest(input) {
  if (input.schema !== 1) return "ERR_SCHEMA";
  if (!input.signature) return "ERR_SIGNATURE";
  if (input.url !== FIXTURE_ASSET) return "ERR_ORIGIN";
  if (input.abi !== "aarch64") return "ERR_ABI";
  if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > 1024) return "ERR_SIZE";
  return input.digest === "2".repeat(64) ? "OK" : "ERR_DIGEST";
}

function archive(input) {
  if (!["opencode", "LICENSE"].includes(input.path)) return "ERR_ENTRY";
  if (input.kind !== "file") return "ERR_KIND";
  if (input.duplicate) return "ERR_DUPLICATE";
  if (!Number.isSafeInteger(input.size) || input.size < 0 || input.size > 1024) return "ERR_SIZE";
  if (input.extractedBytes > 2048 || input.entries > 2) return "ERR_QUOTA";
  return "OK";
}

function transaction(input) {
  const result = {
    status: "OK",
    active: input.state === "empty" ? null : input.state,
    previous: input.state === "owned" ? "known-good" : null,
    userFiles: "unchanged",
    isolated: false,
  };
  function stop(status) {
    return { ...result, status };
  }

  if (input.interrupt === "before-lock") return stop("ERR_INTERRUPTED");
  if (input.lock !== "free") return stop("ERR_BUSY");
  if (input.interrupt === "after-lock") return stop("ERR_INTERRUPTED");
  if (!["owned", "empty"].includes(input.state)) return stop("ERR_OWNERSHIP");
  if (input.state === "empty" && input.operation !== "install") {
    return stop(input.operation === "uninstall" ? "NOOP" : "ERR_NO_SLOT");
  }
  if (input.state === "owned" && input.operation === "install" && input.target === "same") {
    return stop("NOOP");
  }
  if (!input.consent) return stop("ERR_DECLINED");
  if (input.interrupt === "before-stage") return stop("ERR_INTERRUPTED");
  if (input.failure === "verify") return stop("ERR_INTEGRITY");
  if (input.failure !== "ready") return stop("ERR_" + input.failure.toUpperCase());
  if (input.interrupt === "before-commit") return stop("ERR_INTERRUPTED");

  const oldSlot = result.active;
  switch (input.operation) {
    case "install":
    case "update":
      result.active = "candidate";
      result.isolated = input.target === "new-isolated";
      break;
    case "rollback":
      result.active = result.previous;
      break;
    case "uninstall":
      result.active = null;
      break;
    default:
      throw new Error("Unexpected transaction action");
  }
  result.previous = oldSlot;
  if (input.interrupt === "after-commit") result.status = "COMMITTED_RECOVER";
  return result;
}

const validators = { platform, workspace, manifest, archive };

export function evaluate(family, input) {
  if (family === "transaction") return transaction(input);
  return { status: validators[family](input) };
}
