import { readFileSync } from "node:fs";
import { maxSteps } from "./steps.ts";
import { wallNames } from "./wall.ts";

type Section = { attributes: string; body: string };

const stepClassPattern = /^(s|h|g|k)(\d+)$/;

function attribute(attributes: string, name: string): string | undefined {
  return attributes.match(new RegExp(name + '="([^"]*)"'))?.[1];
}

function checkTheme(style: string): string[] {
  const outsideTheme = style.replace(/:root\s*\{[^}]*\}/g, "");
  const literals = outsideTheme.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? [];
  return literals.map((literal) => "literal color outside :root: " + literal);
}

function stepClasses(section: Section): number[] {
  const classes = [
    section.attributes,
    ...[...section.body.matchAll(/class="([^"]*)"/g)].map((match) => match[1]),
  ];
  return classes
    .flatMap((value) => value.split(/\s+/))
    .flatMap((token) => {
      const match = token.match(stepClassPattern);
      return match ? [Number(match[2])] : [];
    });
}

function checkSection(section: Section, index: number): string[] {
  const name = attribute(section.attributes, "data-slug") ?? "#" + (index + 1);
  const steps = Number(attribute(section.attributes, "data-steps") ?? 1);
  const problems: string[] = [];
  if (!/^[a-z0-9-]+$/.test(attribute(section.attributes, "data-slug") ?? ""))
    problems.push(name + ": data-slug must be kebab-case");
  if (!attribute(section.attributes, "data-title"))
    problems.push(name + ": data-title is missing");
  const classes = stepClasses(section);
  classes.forEach((step) => {
    if (step > maxSteps)
      problems.push(name + ": step class " + step + " exceeds " + maxSteps);
    if (step >= steps)
      problems.push(
        name + ": step class " + step + " exceeds data-steps=" + steps,
      );
  });
  const lastShown = Math.max(...classes);
  if (classes.length && lastShown < steps - 1)
    problems.push(
      name +
        ": data-steps=" +
        steps +
        " but nothing appears after step " +
        lastShown,
    );
  return problems;
}

const maxFlowWidth = 110;

function checkWalls(html: string): string[] {
  const names = wallNames();
  return [...html.matchAll(/data-wall="([^"]*)"/g)]
    .map((match) => match[1])
    .filter((wall) => !names.includes(wall))
    .map((wall) => "unknown wall: " + wall);
}

function checkFlows(html: string): string[] {
  return [
    ...html.matchAll(/<pre class="flow[^"]*"[^>]*>([\s\S]*?)<\/pre>/g),
  ].flatMap((match) => {
    const text = match[1]
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
    const widest = Math.max(...text.split("\n").map((line) => line.length));
    return widest > maxFlowWidth
      ? ["ascii block wider than " + maxFlowWidth + "ch: " + widest]
      : [];
  });
}

function checkQuestions(html: string): string[] {
  return [...html.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g)]
    .filter(
      (match) =>
        !/<h2 class="q">[^<]*[\s\S]*?<\/h2>/.test(match[2]) ||
        /<h2 class="q">\s*<\/h2>/.test(match[2]),
    )
    .map(
      (match) =>
        (match[1].match(/data-slug="([^"]*)"/)?.[1] ?? "slide") +
        ": h2.q is missing or empty",
    );
}

function checkSections(html: string): string[] {
  const sections = [
    ...html.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g),
  ].map((match): Section => ({ attributes: match[1], body: match[2] }));
  const slugs = sections.map((section) =>
    attribute(section.attributes, "data-slug"),
  );
  const duplicates = slugs.filter(
    (slug, index) => slugs.indexOf(slug) !== index,
  );
  const problems = sections.flatMap(checkSection);
  duplicates.forEach((slug) => problems.push("duplicate slug: " + slug));
  if (!sections.length) process.stdout.write("no slides yet\n");
  return problems;
}

const file = process.argv[2];
if (!file) {
  process.stderr.write("usage: node check.ts <deck.html>\n");
  process.exit(2);
}
const html = readFileSync(file, "utf8");
const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
const problems = [
  ...checkTheme(style),
  ...checkSections(html),
  ...checkWalls(html),
  ...checkFlows(html),
  ...checkQuestions(html),
];
problems.forEach((problem) => process.stdout.write(problem + "\n"));
process.stdout.write(
  problems.length ? problems.length + " problem(s)\n" : "ok\n",
);
process.exit(problems.length ? 1 : 0);
