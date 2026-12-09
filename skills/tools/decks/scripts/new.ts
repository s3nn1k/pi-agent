import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bakedWall, wallNames } from "./wall.ts";

const assetsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");

function readAsset(name: string): string {
  return readFileSync(join(assetsDir, name), "utf8").trimEnd();
}

export function render(output: string): string {
  const name = basename(output);
  const replacements: [string, string][] = [
    ["<!-- TITLE -->", name.replace(/\.html$/, "")],
    ["<!-- FILE -->", "./decks/" + name],
    ["/* THEME */", readAsset("theme.css")],
    ["/* CORE */", readAsset("core.css")],
    ["/* STEPS */", readAsset("steps.css")],
    ["/* SLIDES */", readAsset("slides.css")],
    ["/* SLIDE-CSS */", ""],
    ["<!-- WALLS -->", wallNames().map(bakedWall).join("")],
    ["/* RUNTIME */", readAsset("runtime.js")],
  ];
  return replacements.reduce(
    (html, [token, content]) => html.replace(token, () => content),
    readAsset("template.html"),
  );
}

export function build(output: string, force: boolean): string {
  const target = resolve(output);
  if (existsSync(target) && !force)
    throw new Error("exists: " + target + " (use --force to overwrite)");
  writeFileSync(target, render(target));
  return target;
}
