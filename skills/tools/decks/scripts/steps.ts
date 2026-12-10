import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const maxSteps = 15;

function scoped(step: number, letter: string): string {
  return Array.from(
    { length: step },
    (_, index) => '.slide[data-step="' + step + '"] .' + letter + (index + 1),
  ).join(",");
}

export function renderSteps(): string {
  const all = (letter: string) =>
    Array.from(
      { length: maxSteps },
      (_, index) => "." + letter + (index + 1),
    ).join(",");
  const lines = [all("s") + "{opacity:0}"];
  for (let step = 1; step <= maxSteps; step++) {
    lines.push(scoped(step, "s") + "{opacity:1}");
    lines.push(
      '.slide[data-step="' +
        step +
        '"]:has(> .answer.s' +
        step +
        ") > :not(.answer):not(.q):not(.wallbox){opacity:.16}",
    );
  }
  return lines.join("\n") + "\n";
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] === scriptPath) {
  const target = join(dirname(scriptPath), "..", "assets", "steps.css");
  if (process.argv[2] === "--check") {
    const fresh = readFileSync(target, "utf8") === renderSteps();
    process.stdout.write(fresh ? "ok\n" : "steps.css differs from steps.ts\n");
    process.exit(fresh ? 0 : 1);
  }
  writeFileSync(target, renderSteps());
}
