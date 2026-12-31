export type TokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "type";
export interface Span { text: string; kind: TokenKind; changed: boolean }

const NUMBER = String.raw`\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`;
function combined(patterns: string[]): RegExp {
  return new RegExp(patterns.join("|"), "g");
}

function groupPatterns(comment: string, string: string, extra: string[]): string[] {
  return [
    `(?<comment>${comment})`,
    `(?<string>${string})`,
    `(?<number>${NUMBER})`,
    ...extra,
  ];
}

const QUOTE_STRING = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|` + "`" + String.raw`(?:\\.|[^` + "`" + String.raw`\\])*)`;
const DOUBLE_QUOTE_STRING = String.raw`"(?:\\.|[^"\\])*"`;
const SINGLE_QUOTE_STRING = String.raw`'(?:\\.|[^'\\])*'`;
const C_COMMENT = String.raw`(?://.*|/\*.*?\*/|/\*.*)`;
const HASH_COMMENT = String.raw`#.*`;

function keywords(list: string[]): string {
  return `(?<keyword>\\b(?:${list.join("|")})\\b)`;
}

const TYPE_IDENT = `(?<type>\\b[A-Z][A-Za-z0-9_$]*\\b)`;

function patternsForExtension(ext: string): RegExp | null {
  switch (ext) {
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return combined(
        groupPatterns(
          C_COMMENT,
          QUOTE_STRING,
          [
            keywords([
              "abstract", "as", "async", "await", "break", "case", "catch", "class", "const",
              "continue", "declare", "default", "delete", "do", "else", "enum", "export",
              "extends", "false", "finally", "for", "from", "function", "get", "if", "implements",
              "import", "in", "instanceof", "interface", "let", "namespace", "new", "null",
              "of", "private", "protected", "public", "readonly", "return", "set", "static",
              "super", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined",
              "var", "void", "while", "yield",
            ]),
            TYPE_IDENT,
          ],
        ),
      );
    case ".json":
      return combined([
        `(?<string>${DOUBLE_QUOTE_STRING})`,
        `(?<number>${NUMBER})`,
        keywords(["true", "false", "null"]),
      ]);
    case ".py":
      return combined(
        groupPatterns(
          HASH_COMMENT,
          String.raw`(?:"""(?:[^"\\]|\\.)*"""|'''(?:[^'\\]|\\.)*'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')`,
          [
            keywords([
              "None", "True", "False", "and", "as", "assert", "async", "await", "break",
              "class", "continue", "def", "del", "elif", "else", "except", "finally", "for",
              "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or",
              "pass", "raise", "return", "try", "while", "with", "yield",
            ]),
            TYPE_IDENT,
          ],
        ),
      );
    case ".kt":
    case ".kts":
    case ".java":
      return combined(
        groupPatterns(
          C_COMMENT,
          String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])')`,
          [
            keywords([
              "abstract", "as", "break", "by", "catch", "class", "companion", "continue",
              "data", "default", "do", "else", "enum", "extends", "false", "final", "finally",
              "for", "fun", "get", "if", "implements", "import", "in", "init", "interface",
              "is", "lateinit", "lazy", "new", "null", "object", "override", "package",
              "private", "protected", "public", "return", "sealed", "set", "static", "super",
              "suspend", "this", "throw", "true", "try", "val", "var", "void", "when",
              "where", "while",
            ]),
            TYPE_IDENT,
          ],
        ),
      );
    case ".swift":
      return combined(
        groupPatterns(
          C_COMMENT,
          DOUBLE_QUOTE_STRING,
          [
            keywords([
              "associatedtype", "async", "await", "break", "case", "catch", "class", "defer",
              "default", "deinit", "do", "else", "enum", "extension", "fallthrough", "fileprivate",
              "final", "for", "func", "guard", "if", "import", "in", "init", "internal", "let",
              "mutating", "nil", "nonmutating", "open", "operator", "override", "private",
              "protocol", "public", "repeat", "return", "static", "struct", "subscript",
              "super", "switch", "throw", "throws", "true", "try", "typealias", "var", "where",
              "while",
            ]),
            TYPE_IDENT,
          ],
        ),
      );
    case ".go":
      return combined(
        groupPatterns(
          C_COMMENT,
          QUOTE_STRING,
          [
            keywords([
              "bool", "break", "byte", "case", "chan", "complex64", "complex128", "const",
              "continue", "default", "defer", "else", "fallthrough", "float32", "float64",
              "for", "func", "go", "goto", "if", "imag", "import", "int", "int8", "int16",
              "int32", "int64", "interface", "map", "nil", "package", "range", "real",
              "return", "rune", "select", "string", "struct", "switch", "true", "type",
              "uint", "uint8", "uint16", "uint32", "uint64", "uintptr", "var", "while",
            ]),
            TYPE_IDENT,
          ],
        ),
      );
    case ".rs":
      return combined(
        groupPatterns(
          C_COMMENT,
          DOUBLE_QUOTE_STRING,
          [
            keywords([
              "Err", "None", "Ok", "Some", "async", "await", "break", "const", "continue",
              "crate", "dyn", "else", "enum", "extern", "false", "fn", "for", "if", "impl",
              "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return",
              "self", "Self", "static", "struct", "super", "trait", "true", "type", "unsafe",
              "use", "where", "while",
            ]),
            TYPE_IDENT,
          ],
        ),
      );
    case ".css":
    case ".scss":
      return combined([
        `(?<comment>/\\*.*?\\*/|/\\*.*)`,
        `(?<string>${DOUBLE_QUOTE_STRING}|${SINGLE_QUOTE_STRING})`,
        String.raw`(?<number>\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|vmin|vmax|s|ms|deg|fr)?\b)`,
        `(?<keyword>@[A-Za-z_-]+)`,
      ]);
    case ".md":
    case ".mdx":
      return combined([
        `(?<type>^#{1,6} .*$)`,
        String.raw`(?<string>\`[^\`]*\`)`,
      ]);
    case ".sh":
    case ".bash":
    case ".zsh":
      return combined(
        groupPatterns(
          HASH_COMMENT,
          String.raw`(?:"(?:\\.|[^"\\])*"|'(?:[^'\\])')`,
          [
            keywords([
              "case", "do", "done", "elif", "else", "esac", "exit", "export", "fi", "for",
              "function", "if", "in", "local", "readonly", "return", "source", "then",
              "while",
            ]),
          ],
        ),
      );
    case ".yml":
    case ".yaml":
      return combined([
        `(?<comment>${HASH_COMMENT})`,
        `(?<string>${DOUBLE_QUOTE_STRING}|${SINGLE_QUOTE_STRING})`,
        `(?<number>${NUMBER})`,
        String.raw`(?<type>^[A-Za-z0-9_-]+(?=\s*:))`,
        keywords(["false", "no", "null", "off", "on", "true", "yes"]),
      ]);
    default:
      return null;
  }
}

function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot === -1 ? "" : base.slice(dot).toLowerCase();
}

function tokenize(text: string, path: string): { text: string; kind: TokenKind }[] {
  const regex = patternsForExtension(extensionOf(path));
  if (regex === null) return [{ text, kind: "plain" }];
  const tokens: { text: string; kind: TokenKind }[] = [];
  let lastIndex = 0;
  let match = regex.exec(text);
  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: text.slice(lastIndex, match.index), kind: "plain" });
    }
    const groups = match.groups ?? {};
    const kind: TokenKind =
      groups.comment !== undefined
        ? "comment"
        : groups.string !== undefined
          ? "string"
          : groups.number !== undefined
            ? "number"
            : groups.keyword !== undefined
              ? "keyword"
              : groups.type !== undefined
                ? "type"
                : "plain";
    tokens.push({ text: match[0], kind });
    lastIndex = match.index + match[0].length;
    match = regex.exec(text);
  }
  if (lastIndex < text.length) {
    tokens.push({ text: text.slice(lastIndex), kind: "plain" });
  }
  return tokens;
}

export function splitSpansByRanges<
  T extends { text: string },
  R extends { start: number; end: number },
  O,
>(
  spans: T[],
  ranges: readonly R[],
  make: (span: T, text: string, range: R | null) => O,
): O[] {
  if (ranges.length === 0) {
    return spans.map((span) => make(span, span.text, null));
  }
  const result: O[] = [];
  let offset = 0;
  for (const span of spans) {
    let cursor = 0;
    for (const range of ranges) {
      const localStart = Math.max(0, range.start - offset);
      const localEnd = Math.min(span.text.length, range.end - offset);
      if (localEnd <= cursor || localStart >= span.text.length) continue;
      if (localStart > cursor) {
        result.push(make(span, span.text.slice(cursor, localStart), null));
      }
      const matchStart = Math.max(cursor, localStart);
      if (matchStart < localEnd) {
        result.push(make(span, span.text.slice(matchStart, localEnd), range));
        cursor = localEnd;
      }
    }
    if (cursor < span.text.length) {
      result.push(make(span, span.text.slice(cursor), null));
    }
    offset += span.text.length;
  }
  return result;
}

function applyChanged(
  tokens: { text: string; kind: TokenKind }[],
  changed: [number, number][],
  textLength: number,
): Span[] {
  const ranges = changed
    .map(([start, end]) => ({ start: Math.max(0, start), end: Math.min(textLength, end) }))
    .filter((range) => range.start < range.end)
    .sort((a, b) => a.start - b.start);
  return splitSpansByRanges(tokens, ranges, (token, text, range) => ({
    text,
    kind: token.kind,
    changed: range !== null,
  }));
}

export function highlightLine(
  text: string,
  path: string,
  changed: [number, number][],
): Span[] {
  if (text === "") return [];
  return applyChanged(tokenize(text, path), changed, text.length);
}

export function changedRanges(
  before: string,
  after: string,
): { before: [number, number][]; after: [number, number][] } {
  if (before.length > 400 || after.length > 400 || before === after) {
    return { before: [], after: [] };
  }
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }
  const result: { before: [number, number][]; after: [number, number][] } = { before: [], after: [] };
  const beforeEnd = before.length - suffix;
  if (prefix < beforeEnd) result.before.push([prefix, beforeEnd]);
  const afterEnd = after.length - suffix;
  if (prefix < afterEnd) result.after.push([prefix, afterEnd]);
  return result;
}
