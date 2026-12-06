import type { NormalizedCodeLanguage } from "./code-artifact-parser.js";

export type SyntaxTokenType =
  | "plain"
  | "keyword"
  | "builtin"
  | "string"
  | "comment"
  | "number"
  | "tag"
  | "attr"
  | "operator";

export interface SyntaxToken {
  type: SyntaxTokenType;
  text: string;
}

const MAX_HIGHLIGHT_CHARS = 32_000;

const PYTHON_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
  "match",
  "case",
]);

const PYTHON_BUILTINS = new Set([
  "abs",
  "all",
  "any",
  "bool",
  "dict",
  "enumerate",
  "float",
  "int",
  "len",
  "list",
  "map",
  "max",
  "min",
  "print",
  "range",
  "repr",
  "set",
  "sorted",
  "str",
  "sum",
  "super",
  "tuple",
  "type",
  "zip",
  "self",
  "cls",
  "ABC",
  "abstractmethod",
  "__name__",
  "__init__",
]);

const JS_KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "null",
  "of",
  "return",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
  "interface",
  "type",
]);

const JS_BUILTINS = new Set([
  "Array",
  "Boolean",
  "console",
  "document",
  "Error",
  "JSON",
  "Math",
  "Number",
  "Object",
  "Promise",
  "Set",
  "Map",
  "String",
  "window",
]);

function pushToken(
  tokens: SyntaxToken[],
  type: SyntaxTokenType,
  text: string,
): void {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.type === type) {
    prev.text += text;
    return;
  }
  tokens.push({ type, text });
}

function tokenizeCodePattern(
  code: string,
  pattern: RegExp,
  classify: (match: RegExpExecArray) => SyntaxTokenType,
): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let cursor = 0;
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(code)) !== null) {
    if (match.index > cursor) {
      pushToken(tokens, "plain", code.slice(cursor, match.index));
    }
    pushToken(tokens, classify(match), match[0]);
    cursor = match.index + match[0].length;
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
    }
  }
  if (cursor < code.length) {
    pushToken(tokens, "plain", code.slice(cursor));
  }
  return tokens;
}

const PY_TOKEN_RE =
  /#[^\n]*|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|@[A-Za-z_][A-Za-z0-9_.]*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|[+\-*/%=<>!&|^~:]+/g;

const JS_TOKEN_RE =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b|[+\-*/%=<>!&|^~?:]+/g;

const HTML_TOKEN_RE =
  /<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9:-]*|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\b[A-Za-z_:][A-Za-z0-9_.:-]*(?=\s*=)|\/?>/g;

const JSON_TOKEN_RE =
  /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g;

/**
 * Lightweight zero-dependency syntax tokenizer for IDE-style code highlighting
 * without innerHTML / v-html or heavy editor bundles.
 */
export function tokenizeCodeSyntax(
  code: string,
  language: NormalizedCodeLanguage | string,
): SyntaxToken[] {
  if (!code) return [];
  if (code.length > MAX_HIGHLIGHT_CHARS) {
    return [{ type: "plain", text: code }];
  }

  const lang = String(language || "text").toLowerCase();

  if (lang === "python" || lang === "py") {
    return tokenizeCodePattern(code, PY_TOKEN_RE, (m) => {
      const text = m[0];
      if (text.startsWith("#")) return "comment";
      if (m[1]) return "string";
      if (text.startsWith("@")) return "builtin";
      if (/^\d/.test(text)) return "number";
      if (PYTHON_KEYWORDS.has(text)) return "keyword";
      if (PYTHON_BUILTINS.has(text)) return "builtin";
      if (/^[+\-*/%=<>!&|^~:]+$/.test(text)) return "operator";
      return "plain";
    });
  }

  if (
    lang === "javascript" ||
    lang === "js" ||
    lang === "typescript" ||
    lang === "ts"
  ) {
    return tokenizeCodePattern(code, JS_TOKEN_RE, (m) => {
      const text = m[0];
      if (text.startsWith("//") || text.startsWith("/*")) return "comment";
      if (m[1]) return "string";
      if (/^\d/.test(text)) return "number";
      if (JS_KEYWORDS.has(text)) return "keyword";
      if (JS_BUILTINS.has(text)) return "builtin";
      if (/^[+\-*/%=<>!&|^~?:]+$/.test(text)) return "operator";
      return "plain";
    });
  }

  if (lang === "html" || lang === "htm" || lang === "svg") {
    return tokenizeCodePattern(code, HTML_TOKEN_RE, (m) => {
      const text = m[0];
      if (text.startsWith("<!--")) return "comment";
      if (text.startsWith("<") || text === ">" || text === "/>") return "tag";
      if (text.startsWith('"') || text.startsWith("'")) return "string";
      return "attr";
    });
  }

  if (lang === "json") {
    return tokenizeCodePattern(code, JSON_TOKEN_RE, (m) => {
      const text = m[0];
      if (text.startsWith('"')) {
        const after = code.slice(m.index + text.length);
        return /^\s*:/.test(after) ? "attr" : "string";
      }
      if (text === "true" || text === "false" || text === "null") {
        return "keyword";
      }
      return "number";
    });
  }

  return [{ type: "plain", text: code }];
}
