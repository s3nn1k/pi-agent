import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "./new.ts";
import { checkDeck } from "./check.ts";
import { measureDeck } from "./measure.ts";

const usage = "usage: node deck.ts <build|check|measure> <deck.html> [--force]";

function report(problems: string[]): void {
  problems.forEach((problem) => process.stdout.write(problem + "\n"));
  process.stdout.write(
    problems.length ? problems.length + " problem(s)\n" : "ok\n",
  );
  process.exitCode = problems.length ? 1 : 0;
}

async function main(): Promise<void> {
  const [command, file, ...flags] = process.argv.slice(2);
  if (command === "build" && file) {
    process.stdout.write(
      build(resolve(file), flags.includes("--force")) + "\n",
    );
    return;
  }
  if ((command === "check" || command === "measure") && file) {
    if (!existsSync(file)) throw new Error("deck not found: " + file);
    report(command === "check" ? checkDeck(file) : await measureDeck(file));
    return;
  }
  process.stderr.write(usage + "\n");
  process.exit(2);
}

main();
