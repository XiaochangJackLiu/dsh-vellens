import { spawnSync } from "node:child_process";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { TextDecoder } from "node:util";

const MAX_BLOB_BYTES = 8 * 1024 * 1024;
const MAX_GIT_OUTPUT = 32 * 1024 * 1024;
const MAX_FINDINGS_PER_BLOB = 12;
const utf8Path = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const gitEnvironment = {
  ...process.env,
  GIT_ALLOW_PROTOCOL: "",
  GIT_NO_LAZY_FETCH: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
};
for (const key of [
  "GIT_INDEX_FILE", "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_OBJECT_DIRECTORY",
]) {
  if (gitEnvironment[key]) gitEnvironment[key] = resolve(gitEnvironment[key]);
}

function git(cwd, args, input) {
  const result = spawnSync(
    "git",
    ["--no-pager", "-c", "core.fsmonitor=false", ...args],
    { cwd, env: gitEnvironment, input, windowsHide: true, maxBuffer: MAX_GIT_OUTPUT },
  );
  if (result.status !== 0 || result.error || !Buffer.isBuffer(result.stdout)) {
    throw new Error("Git input could not be read.");
  }
  return result.stdout;
}

function nulRecords(buffer) {
  if (buffer.length === 0) return [];
  const records = [];
  let start = 0;
  for (let end = buffer.indexOf(0); end !== -1; end = buffer.indexOf(0, start)) {
    records.push(buffer.subarray(start, end));
    start = end + 1;
  }
  if (start !== buffer.length) throw new Error("Incomplete Git records.");
  return records;
}

function gitPath(bytes) {
  const name = utf8Path.decode(bytes);
  if (!name) throw new Error("Empty Git path.");
  return name;
}

function stagedEntries(root) {
  const records = nulRecords(git(root, [
    "diff", "--cached", "--raw", "-z", "--abbrev=64", "--no-renames",
    "--no-relative", "--no-ext-diff", "--no-textconv", "--ita-invisible-in-index", "--",
  ]));
  if (records.length % 2 !== 0) throw new Error("Unexpected staged entries.");
  const entries = [];
  for (let i = 0; i < records.length; i += 2) {
    const header = /^:[0-7]{6} ([0-7]{6}) [0-9a-f]{40,64} ([0-9a-f]{40,64}) ([A-Z])$/
      .exec(records[i].toString("ascii"));
    if (!header) throw new Error("Unexpected staged entry.");
    const [, mode, oid, status] = header;
    if (status === "D") continue;
    if (!["A", "M", "T", "U"].includes(status)) throw new Error("Unknown staged status.");
    entries.push({ mode, oid, name: gitPath(records[i + 1]), unmerged: status === "U" });
  }
  return entries;
}

function indexedEntries(root) {
  return nulRecords(git(root, ["ls-files", "--stage", "--full-name", "-z", "--"]))
    .map((record) => {
      const tab = record.indexOf(9);
      if (tab < 0) throw new Error("Missing index field delimiter.");
      const header = /^([0-7]{6}) ([0-9a-f]{40,64}) ([0-3])$/
        .exec(record.subarray(0, tab).toString("ascii"));
      if (!header) throw new Error("Unexpected index entry.");
      const [, mode, oid, stage] = header;
      return { mode, oid, name: gitPath(record.subarray(tab + 1)), unmerged: stage !== "0" };
    });
}

function isPrivateIPv4(address) {
  const [first, second, ...remaining] = address.split(".").map(Number);
  if ([first, second, ...remaining].some((part) => part > 255)) return false;
  return first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254) ||
    (first === 100 && second >= 64 && second <= 127);
}

function hasPrivateIPv4(text) {
  for (const [address] of text.matchAll(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)/g)) {
    if (isPrivateIPv4(address)) return true;
  }
  return false;
}

function hasPrivateIPv6(text) {
  for (const [address] of text.matchAll(/(?<![0-9a-f])(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):[0-9a-f:.]+/gi)) {
    const candidate = address.replace(/\.+$/, "");
    if (isIP(candidate) === 6 || (!candidate.endsWith("::") &&
          candidate.endsWith(":") && isIP(candidate.slice(0, -1)) === 6)) return true;
  }
  return false;
}

const internalSuffix = /\.(?:corp|internal|intranet|lan|local|private|home|home\.arpa)$/i;
const syntheticLabel = /^(?:localhost|example|invalid|test)$/i;

function hasInternalHost(text) {
  for (const [host] of text.matchAll(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*\b/gi)) {
    if (internalSuffix.test(host)) return true;
  }
  for (const [, host] of text.matchAll(/\b(?:https?|wss?|ssh|smb|ftp):\/\/(?:[^\/\s@]+@)?([a-z0-9_-]+)(?=[:/?#\s"')`]|$)/gi)) {
    if (!syntheticLabel.test(host)) return true;
  }
  return false;
}

function hasMachinePath(text) {
  if (/(?<![\w])[a-z]:[\\/]+[a-z0-9_.~\u0080-\uffff]/i.test(text)) return true;
  if (/\\{2,}[a-z0-9._$?-]+\\{1,}[a-z0-9._$-]+/i.test(text)) return true;
  if (/\bfile:\/\/[^\s<>]+/i.test(text)) return true;
  if (/(^|[\s"'`=(\[{,>])\/(?:home\/[^\/\s<>"']+|var\/home\/[^\/\s<>"']+|Users\/[^\/\s<>"']+|root\/[^\/\s<>"']+|mnt\/[a-z]\/[^\/\s<>"']+|Volumes\/[^\/\s<>"']+)/i.test(text)) {
    return true;
  }
  for (const [, host] of text.matchAll(/(?<![:/\\\w+])\/\/([a-z0-9._$-]+)\/[a-z0-9._$-]+/gi)) {
    if ((!host.includes(".") && !syntheticLabel.test(host)) || internalSuffix.test(host)) return true;
  }
  return false;
}

function isPlaceholder(value) {
  return /^(?:<[\w .-]+>|(?:your|example|dummy|fake|test|sample|placeholder|redacted)(?:[-_ ][\w.-]+)?|changeme|none|null|undefined|not-a-real-[\w-]+|\*+)$/i
    .test(value);
}

function hasCredentialAssignment(text) {
  const assignment = /(?<![\w-])(?:password|passwd|client[_-]?secret|api[_-]?key|access[_-]?token|auth[_-]?token|secret[_-]?key)["']?\s*[:=]\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s,;#<>{}[\]"'`()]+))/gi;
  for (const [, double, single, unquoted] of text.matchAll(assignment)) {
    const value = (double ?? single ?? unquoted).trim();
    if (!value || isPlaceholder(value) || value.startsWith("$") || value.startsWith("%")) continue;
    if (unquoted !== undefined && /\b(?:env|process|settings|config|secrets|options|context|os|import)\b/i.test(value)) continue;
    if (value.length >= 4) return true;
  }
  return false;
}

function rules(text) {
  const hits = [];
  if (hasPrivateIPv4(text)) hits.push("private-ipv4");
  if (hasPrivateIPv6(text)) hits.push("private-ipv6");
  if (hasInternalHost(text)) hits.push("internal-host");
  if (hasMachinePath(text)) hits.push("machine-path");
  if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.test(text)) hits.push("private-key-marker");
  if (/\b(?:gh[pousr]_[a-z0-9]{20,255}|github_pat_[a-z0-9_]{20,255}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[a-z0-9-]{12,}|sk-(?:proj-|ant-)?[a-z0-9_-]{20,})\b/i.test(text)) {
    hits.push("credential-token");
  }
  if (/\b(?:https?|ftp):\/\/[^\/\s:@]+:[^\/\s@]+@/i.test(text)) hits.push("credential-url");
  if (/\bauthorization["']?\s*:\s*["']?bearer\s+[a-z0-9._~+/-]{16,}={0,2}\b/i.test(text)) {
    hits.push("credential-bearer");
  }
  if (hasCredentialAssignment(text)) hits.push("credential-assignment");
  return hits;
}

function displayPath(name, number, hits) {
  if (hits.length) return "<redacted path #" + number + ">";
  return JSON.stringify(name).replace(/[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}

function metadata(root, oids) {
  if (!oids.length) return new Map();
  const response = git(root, ["cat-file", "--batch-check"],
    Buffer.from(oids.join("\n") + "\n", "ascii")).toString("ascii");
  const lines = response.split("\n");
  if (lines.pop() !== "" || lines.length !== oids.length) throw new Error("Unexpected blob metadata.");
  return new Map(oids.map((oid, index) => {
    const match = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(lines[index]);
    if (match?.[1] !== oid) return [oid, null];
    const size = Number(match[2]);
    return [oid, Number.isSafeInteger(size) ? size : null];
  }));
}

function scanBlob(root, oid, size) {
  if (size == null) return { error: "unreadable-git-blob" };
  if (size > MAX_BLOB_BYTES) return { review: "oversize-blob-review" };
  let bytes;
  try {
    bytes = git(root, ["cat-file", "blob", oid]);
  } catch {
    return { error: "unreadable-git-blob" };
  }
  if (bytes.length !== size) return { error: "incomplete-git-blob" };
  let text;
  try {
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" :
      bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return { review: "binary-or-encoding-review" };
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return { review: "binary-or-encoding-review" };
  if (text.startsWith("version https://git-lfs.github.com/spec/v1")) return { review: "lfs-pointer-review" };

  const findings = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i += 1) {
    for (const rule of rules(lines[i])) {
      findings.push({ line: i + 1, rule });
      if (findings.length >= MAX_FINDINGS_PER_BLOB) return { findings, capped: true };
    }
  }
  return { findings };
}

const regularModes = new Set(["100644", "100755", "120000"]);
const opaqueExtension = /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz|zst|jar|war|pdf|png|jpe?g|gif|webp|ico|mp[34]|avi|mov|webm|woff2?|ttf|otf|exe|dll|so|dylib|bin|wasm|sqlite3?|db|pfx|p12|xlsx|docx|pptx)$/i;

function scan(root, entries, mode) {
  const oids = [...new Set(entries.filter(({ mode, unmerged, name }) =>
    !unmerged && regularModes.has(mode) && !opaqueExtension.test(name)).map(({ oid }) => oid))];
  const sizes = metadata(root, oids);
  const results = new Map();
  const unmerged = new Set();
  let findings = 0;
  let errors = 0;

  for (const [index, entry] of entries.entries()) {
    const { mode: fileMode, name, oid } = entry;
    const pathHits = rules(name);
    const path = displayPath(name, index + 1, pathHits);
    const report = (kind, rule, line) => {
      console.error(kind + " " + rule + " at " + path +
        (line === undefined ? "" : ":" + line));
    };

    if (entry.unmerged) {
      if (!unmerged.has(name)) {
        unmerged.add(name);
        report("ERROR", "unmerged-index-entry");
        errors += 1;
      }
      continue;
    }
    for (const rule of pathHits) {
      report("BLOCK", "filename-" + rule);
      findings += 1;
    }
    if (!regularModes.has(fileMode) || opaqueExtension.test(name)) {
      report("REVIEW", fileMode === "160000" ? "submodule-review" : "opaque-entry-review");
      findings += 1;
      continue;
    }
    if (!results.has(oid)) results.set(oid, scanBlob(root, oid, sizes.get(oid)));
    const result = results.get(oid);
    if (result.error) {
      report("ERROR", result.error);
      errors += 1;
    } else if (result.review) {
      report("REVIEW", result.review);
      findings += 1;
    } else {
      for (const hit of result.findings) {
        report("BLOCK", hit.rule, hit.line);
        findings += 1;
      }
      if (result.capped) report("NOTICE", "finding-output-limit");
    }
  }

  if (errors || findings) {
    console.error("Public commit gate: " + findings + " finding(s), " + errors + " input error(s).");
    return errors ? 2 : 1;
  }
  console.log("Public commit gate: " + mode + " scan passed (" + entries.length + " paths).");
  return 0;
}

const [mode, extra] = process.argv.slice(2);
if (extra !== undefined || !["--staged", "--indexed"].includes(mode)) {
  console.error("Usage: node features/public-commit-gate/check.mjs --staged|--indexed");
  process.exitCode = 2;
} else {
  try {
    const root = utf8Path.decode(git(process.cwd(), ["rev-parse", "--show-toplevel"]))
      .replace(/\r?\n$/, "");
    const entries = mode === "--staged" ? stagedEntries(root) : indexedEntries(root);
    process.exitCode = scan(root, entries, mode.slice(2));
  } catch {
    console.error("Public commit gate: cannot read the Git index, objects, or a Git path.");
    process.exitCode = 2;
  }
}
