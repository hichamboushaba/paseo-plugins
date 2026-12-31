import type { DiffFile, DiffHunk } from "../shared/contracts.js";

interface FileState {
  aPath: string | null;
  bPath: string | null;
  renameFrom: string | null;
  renameTo: string | null;
  added: boolean;
  deleted: boolean;
  binary: boolean;
  hunks: DiffHunk[];
  oldLeft: number;
  newLeft: number;
  oldLine: number;
  newLine: number;
  additions: number;
  deletions: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const C_ESCAPES: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, '"': 34, "\\": 92 };

export function parsePatch(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: FileState | undefined;
  for (const line of patch.split("\n")) {
    if (file && (file.oldLeft > 0 || file.newLeft > 0)) {
      addHunkLine(file, line);
    } else if (line.startsWith("diff --git ")) {
      if (file) files.push(toDiffFile(file));
      file = startFile(line.slice("diff --git ".length));
    } else if (file) {
      applyHeaderLine(file, line);
    }
  }
  if (file) files.push(toDiffFile(file));
  return files;
}

function unquote(token: string): string {
  if (token.length < 2 || !token.startsWith('"') || !token.endsWith('"')) return token;
  const raw = Buffer.from(token.slice(1, -1), "utf8");
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== 0x5c) {
      out.push(raw[i]);
      continue;
    }
    const next = raw[i + 1];
    if (next >= 0x30 && next <= 0x37) {
      out.push(parseInt(raw.subarray(i + 1, i + 4).toString("latin1"), 8));
      i += 3;
    } else {
      out.push(C_ESCAPES[String.fromCharCode(next)] ?? next);
      i += 1;
    }
  }
  return Buffer.from(out).toString("utf8");
}

function startFile(header: string): FileState {
  const [aPath, bPath] = headerPaths(header);
  return {
    aPath,
    bPath,
    renameFrom: null,
    renameTo: null,
    added: false,
    deleted: false,
    binary: false,
    hunks: [],
    oldLeft: 0,
    newLeft: 0,
    oldLine: 0,
    newLine: 0,
    additions: 0,
    deletions: 0,
  };
}

function applyHeaderLine(file: FileState, line: string): void {
  const hunk = HUNK_HEADER.exec(line);
  if (hunk) {
    startHunk(file, hunk);
  } else if (line.startsWith("rename from ")) {
    file.renameFrom = unquote(line.slice("rename from ".length));
  } else if (line.startsWith("rename to ")) {
    file.renameTo = unquote(line.slice("rename to ".length));
  } else if (line.startsWith("new file mode ")) {
    file.added = true;
  } else if (line.startsWith("deleted file mode ")) {
    file.deleted = true;
  } else if (line.startsWith("Binary files ")) {
    file.binary = true;
  } else if (line.startsWith("--- ")) {
    file.aPath = diffPath(line.slice(4));
    if (file.aPath === null) file.added = true;
  } else if (line.startsWith("+++ ")) {
    file.bPath = diffPath(line.slice(4));
    if (file.bPath === null) file.deleted = true;
  }
}

function startHunk(file: FileState, match: RegExpExecArray): void {
  const hunk: DiffHunk = {
    oldStart: Number(match[1]),
    oldCount: match[2] === undefined ? 1 : Number(match[2]),
    newStart: Number(match[3]),
    newCount: match[4] === undefined ? 1 : Number(match[4]),
    lines: [],
  };
  file.hunks.push(hunk);
  file.oldLeft = hunk.oldCount;
  file.newLeft = hunk.newCount;
  file.oldLine = hunk.oldStart;
  file.newLine = hunk.newStart;
}

function addHunkLine(file: FileState, line: string): void {
  if (line.startsWith("\\")) return;
  const hunk = file.hunks[file.hunks.length - 1];
  if (line.startsWith("+")) {
    hunk.lines.push({ type: "add", oldLine: null, newLine: file.newLine, text: line.slice(1) });
    file.newLine += 1;
    file.newLeft -= 1;
    file.additions += 1;
  } else if (line.startsWith("-")) {
    hunk.lines.push({ type: "remove", oldLine: file.oldLine, newLine: null, text: line.slice(1) });
    file.oldLine += 1;
    file.oldLeft -= 1;
    file.deletions += 1;
  } else {
    const text = line.startsWith(" ") ? line.slice(1) : line;
    hunk.lines.push({ type: "context", oldLine: file.oldLine, newLine: file.newLine, text });
    file.oldLine += 1;
    file.newLine += 1;
    file.oldLeft -= 1;
    file.newLeft -= 1;
  }
}

function toDiffFile(file: FileState): DiffFile {
  const renamed = file.renameFrom !== null;
  const status = renamed ? "renamed" : file.added ? "added" : file.deleted ? "deleted" : "modified";
  return {
    path: file.renameTo ?? file.bPath ?? file.aPath ?? "",
    oldPath: renamed ? file.renameFrom : null,
    status,
    additions: file.additions,
    deletions: file.deletions,
    content: file.binary ? "binary" : "text",
    hunks: file.binary ? [] : file.hunks,
  };
}

function diffPath(raw: string): string | null {
  const path = unquote(raw.replace(/\t$/, ""));
  return path === "/dev/null" ? null : stripPrefix(path);
}

function headerPaths(header: string): [string | null, string | null] {
  if (header.startsWith('"')) {
    const end = closingQuote(header);
    return [stripPrefix(unquote(header.slice(0, end + 1))), stripPrefix(unquote(header.slice(end + 2)))];
  }
  const splits: number[] = [];
  for (let at = header.indexOf(" b/"); at >= 0; at = header.indexOf(" b/", at + 1)) splits.push(at);
  const at = splits.find((index) => header.slice(2, index) === header.slice(index + 3)) ?? splits[0];
  if (at === undefined) return [null, null];
  return [stripPrefix(header.slice(0, at)), stripPrefix(header.slice(at + 1))];
}

function closingQuote(text: string): number {
  let index = 1;
  while (index < text.length && text[index] !== '"') index += text[index] === "\\" ? 2 : 1;
  return index;
}

function stripPrefix(path: string): string {
  return path.replace(/^[ab]\//, "");
}
