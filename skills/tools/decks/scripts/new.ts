import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Options = { output: string; force: boolean };

const assetsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");

function parseArguments(argv: string[]): Options {
  const paths = argv.filter((argument) => !argument.startsWith("--"));
  if (paths.length !== 1) {
    throw new Error("usage: node new.ts <output.html> [--force]");
  }
  return {
    output: resolve(paths[0]),
    force: argv.includes("--force"),
  };
}

function readAsset(name: string): string {
  return readFileSync(join(assetsDir, name), "utf8").trimEnd();
}

function render(options: Options): string {
  const name = basename(options.output);
  const replacements: [string, string][] = [
    ["<!-- TITLE -->", name.replace(/\.html$/, "")],
    ["<!-- FILE -->", "./decks/" + name],
    ["/* THEME */", readAsset("theme.css")],
    ["/* CORE */", readAsset("core.css")],
    ["/* STEPS */", readAsset("steps.css")],
    ["/* SLIDES */", readAsset("slides.css")],
    ["/* SLIDE-CSS */", ""],
    ["<!-- SLIDES -->", ""],
    ["/* RUNTIME */", readAsset("runtime.js")],
  ];
  return replacements.reduce(
    (html, [token, content]) => html.replace(token, () => content),
    readAsset("template.html"),
  );
}

function main(): void {
  const options = parseArguments(process.argv.slice(2));
  if (existsSync(options.output) && !options.force) {
    throw new Error(
      "exists: " + options.output + " (use --force to overwrite)",
    );
  }
  writeFileSync(options.output, render(options));
  process.stdout.write(options.output + "\n");
}

main();
