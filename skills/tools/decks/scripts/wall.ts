import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

type Language = "go" | "sql" | "yaml" | "md" | "js" | "py" | "rs" | "c" | "asm";
type Lexer = { pattern: RegExp; classes: string[] };

const wallsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "assets",
  "walls",
);
const minLines = 64;

const lexers: Record<Language, Lexer> = {
  go: {
    pattern:
      /(\/\/.*$)|("(?:[^"\\]|\\.)*"|\x60[^\x60]*\x60)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)|(\b(?:func|return|if|else|switch|case|default|for|range|var|const|type|struct|interface|package|import|go|defer|select|break|continue)\b)|(\b[A-Z]\w*\b)|(\b[a-z]\w*(?=\())/g,
    classes: ["t-cm", "t-str", "t-num", "t-kw", "t-typ", "t-fn"],
  },
  sql: {
    pattern:
      /(--.*$)|('(?:[^']|'')*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Z][A-Z_]+\b)|(\b[a-z_]+\w*(?=\())/g,
    classes: ["t-cm", "t-str", "t-num", "t-kw", "t-fn"],
  },
  yaml: {
    pattern:
      /(#.*$)|("(?:[^"\\]|\\.)*"|'[^']*')|(\b\d+(?:\.\d+)?[a-z]*\b)|(^[ \t]*[\w.-]+(?=:))|(^[ \t]*-[ \t])|(\{\{[^}]*\}\})/gm,
    classes: ["t-cm", "t-str", "t-num", "t-key", "t-kw", "t-str"],
  },
  md: {
    pattern:
      /(^#{1,6} .*$)|(^[ \t]*<!--.*-->$)|(\x60[^\x60]*\x60)|(^[ \t]*(?:[-*]|\d+\.)\s)|(\[ \])/gm,
    classes: ["t-head", "t-cm", "t-str", "t-kw", "t-kw"],
  },
  js: {
    pattern:
      /(\/\/.*$|\/\*.*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60)|(\b\d+(?:\.\d+)?\b)|(\b(?:const|let|var|function|return|if|else|await|async|import|from|export|new|throw|try|catch|typeof|instanceof)\b)|(\b[a-z]\w*(?=\())/g,
    classes: ["t-cm", "t-str", "t-num", "t-kw", "t-fn"],
  },
  py: {
    pattern:
      /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|^[ \t]*"""[^"]*$)|(\b\d+(?:\.\d+)?\b)|(\b(?:def|class|return|if|elif|else|for|while|in|not|and|or|import|from|with|as|try|except|raise|lambda|None|True|False|yield|async|await|pass|is|del|global|nonlocal)\b)|(\b[A-Z]\w*\b)|(\b[a-z_]\w*(?=\())/gm,
    classes: ["t-cm", "t-str", "t-num", "t-kw", "t-typ", "t-fn"],
  },
  rs: {
    pattern:
      /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?(?:i64|u64|usize)?\b)|(\b(?:fn|let|mut|pub|struct|enum|impl|trait|use|mod|match|if|else|return|where|for|in|async|await|move|dyn|ref|const|static|type|unsafe|crate|super|self|Self)\b)|(\b[A-Z]\w*\b)|(\b[a-z_]\w*(?=[!(]))/gm,
    classes: ["t-cm", "t-str", "t-num", "t-kw", "t-typ", "t-fn"],
  },
  c: {
    pattern:
      /(\/\/.*$|\/\*.*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b0x[0-9a-fA-F]+\b|\b\d+\b)|(\b(?:int|char|void|static|const|struct|typedef|if|else|for|while|return|sizeof|switch|case|break|continue|unsigned|long|goto|do|size_t|uint64_t)\b|^[ \t]*#\w+)|(\b[A-Z][A-Z_]+\b)|(\b[a-z_]\w*(?=\())/gm,
    classes: ["t-cm", "t-str", "t-num", "t-kw", "t-typ", "t-fn"],
  },
  asm: {
    pattern:
      /([#;].*$)|(^[ \t]*\.[a-z]+\b)|(%[a-z0-9]+)|(\$?-?0x[0-9a-fA-F]+|\$-?\d+)\b|(^[ \t]*(?:mov|movl|movq|lea|call|ret|push|pop|jmp|cmp|test|je|jne|jg|jl|jz|jnz|add|sub|syscall|xor|and|or|shl|shr|inc|dec|nop|leave|neg)\b)|(^[ \t]*\.?L\w+:)/gm,
    classes: ["t-cm", "t-kw", "t-typ", "t-num", "t-kw", "t-head"],
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function languageOf(name: string): Language {
  const language = name.split("-")[0];
  if (!(language in lexers)) throw new Error("unknown wall language: " + name);
  return language as Language;
}

function highlightLine(line: string, lexer: Lexer): string {
  let html = "";
  let cursor = 0;
  for (const match of line.matchAll(lexer.pattern)) {
    const groupIndex = match.slice(1).findIndex((group) => group !== undefined);
    if (groupIndex < 0) continue;
    html += escapeHtml(line.slice(cursor, match.index));
    html +=
      '<span class="' +
      lexer.classes[groupIndex] +
      '">' +
      escapeHtml(match[0]) +
      "</span>";
    cursor = match.index + match[0].length;
  }
  return html + escapeHtml(line.slice(cursor));
}

function tile(lines: string[]): string[] {
  const block = [...lines, "", ""];
  const out: string[] = [];
  while (out.length < minLines) out.push(...block);
  return out;
}

export function wallNames(): string[] {
  return readdirSync(wallsDir)
    .filter((file) => file.endsWith(".txt"))
    .map((file) => basename(file, ".txt"))
    .sort();
}

export function bakeWall(name: string): string {
  const source = readFileSync(join(wallsDir, name + ".txt"), "utf8").trimEnd();
  const lexer = lexers[languageOf(name)];
  const lines = tile(source.split("\n")).map((line) =>
    highlightLine(line, lexer),
  );
  return (
    '<pre class="wall" data-wall="' +
    name +
    '" aria-hidden="true">\n' +
    lines.join("\n") +
    "\n</pre>\n"
  );
}

export function bakedWallPath(name: string): string {
  return join(wallsDir, name + ".html");
}

export function bakedWall(name: string): string {
  const path = bakedWallPath(name);
  if (!existsSync(path))
    throw new Error(
      "wall is not baked: " + name + " (run: node wall.ts --bake)",
    );
  return readFileSync(path, "utf8");
}

function bake(): void {
  wallNames().forEach((name) =>
    writeFileSync(bakedWallPath(name), bakeWall(name)),
  );
}

function checkBaked(): string[] {
  return wallNames().flatMap((name) => {
    const path = bakedWallPath(name);
    if (!existsSync(path)) return [name + ": not baked"];
    return readFileSync(path, "utf8") === bakeWall(name)
      ? []
      : [name + ": baked copy differs from source"];
  });
}

function randomName(seed: number | undefined): string {
  const names = wallNames();
  const index =
    seed === undefined
      ? Math.floor(Math.random() * names.length)
      : (seed * 1103515245 + 12345) % names.length;
  return names[Math.abs(index)];
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] === scriptPath) main();

function main(): void {
  const [argument, seedArgument] = process.argv.slice(2);
  if (argument === "--bake") {
    bake();
  } else if (argument === "--check") {
    const drift = checkBaked();
    process.stdout.write(drift.length ? drift.join("\n") + "\n" : "ok\n");
    process.exit(drift.length ? 1 : 0);
  } else if (argument === "--random") {
    process.stdout.write(
      bakedWall(
        randomName(
          seedArgument === undefined ? undefined : Number(seedArgument),
        ),
      ),
    );
  } else if (argument === undefined || argument === "--list") {
    process.stdout.write(wallNames().join("\n") + "\n");
  } else {
    process.stdout.write(bakedWall(argument));
  }
}
