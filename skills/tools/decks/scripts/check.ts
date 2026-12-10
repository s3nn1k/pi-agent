import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { maxSteps } from "./steps.ts";

type Section = { attributes: string; body: string };

const assetsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
const stepClassPattern = /^s(\d+)$/;
const stepTags = new Set([
  "table",
  "td",
  "th",
  "ul",
  "ol",
  "li",
  "tr",
  "p",
  "pre",
  "blockquote",
]);
const runtimeClasses = new Set(["slide", "question", "q", "n", "wallbox"]);
const catalogTags = new Set([
  "h2",
  "p",
  "b",
  "span",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
]);
const maxPreWidth = 80;
const limits = {
  heading: 70,
  words: 60,
  items: 5,
  rows: 6,
  columns: 4,
  cellWords: 8,
  steps: 6,
};

function plain(html: string): string {
  return html
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/g, "")
    .replace(/<span\b[^>]*class="[^"]*\bdim\b[^"]*"[^>]*>[\s\S]*?<\/span>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const words = (html: string): number =>
  plain(html).split(/\s+/).filter(Boolean).length;

function checkLimits(slug: string, body: string): string[] {
  const problems: string[] = [];
  const heading = plain(body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? "");
  if (heading.trim().length > limits.heading)
    problems.push(
      slug +
        ": h2 longer than " +
        limits.heading +
        ": " +
        heading.trim().length,
    );
  if (words(body) > limits.words)
    problems.push(
      slug + ": more than " + limits.words + " words: " + words(body),
    );
  for (const list of body.matchAll(/<[uo]l\b[^>]*>([\s\S]*?)<\/[uo]l>/g))
    if ((list[1].match(/<li\b/g) ?? []).length > limits.items)
      problems.push(slug + ": list longer than " + limits.items + " items");
  for (const table of body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/g)) {
    const rows = [...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)];
    if (rows.length > limits.rows)
      problems.push(slug + ": table has more than " + limits.rows + " rows");
    const columns = Math.max(
      ...rows.map((row) => (row[1].match(/<t[hd]\b/g) ?? []).length),
    );
    if (columns > limits.columns)
      problems.push(
        slug + ": table has more than " + limits.columns + " columns",
      );
    for (const cell of table[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g))
      if (words(cell[1]) > limits.cellWords)
        problems.push(
          slug + ": cell longer than " + limits.cellWords + " words",
        );
  }
  return problems;
}

function attribute(attributes: string, name: string): string | undefined {
  return attributes.match(new RegExp(name + '="([^"]*)"'))?.[1];
}

function catalogClasses(): Set<string> {
  const css = readFileSync(join(assetsDir, "slides.css"), "utf8");
  const names = [...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(
    (match) => match[1],
  );
  return new Set(names.filter((name) => !runtimeClasses.has(name)));
}

function checkTheme(style: string): string[] {
  const outsideTheme = style.replace(/:root\s*\{[^}]*\}/g, "");
  const literals = outsideTheme.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? [];
  return literals.map((literal) => "literal color outside :root: " + literal);
}

function tagged(body: string): { tag: string; classes: string[] }[] {
  return [
    ...body.matchAll(/<([a-zA-Z][\w-]*)\b[^>]*\bclass="([^"]*)"[^>]*>/g),
  ].map((match) => ({
    tag: match[1].toLowerCase(),
    classes: match[2].split(/\s+/),
  }));
}

function stepOf(classes: string[]): number {
  const token = classes.find((token) => stepClassPattern.test(token));
  return token ? Number(token.slice(1)) : 0;
}

function checkClasses(
  slug: string,
  body: string,
  catalog: Set<string>,
): string[] {
  const problems: string[] = [];
  const elements = tagged(body);
  const lastStep = Math.max(0, ...elements.map((el) => stepOf(el.classes)));
  for (const el of elements) {
    for (const token of el.classes) {
      const step = token.match(stepClassPattern);
      if (step) {
        if (Number(step[1]) > limits.steps)
          problems.push(
            slug + ": step class " + token + " exceeds " + limits.steps,
          );
        if (Number(step[1]) > maxSteps)
          problems.push(
            slug + ": step class " + token + " exceeds " + maxSteps,
          );
        if (!stepTags.has(el.tag))
          problems.push(
            slug + ": step class " + token + " on <" + el.tag + ">",
          );
      } else if (token && !catalog.has(token)) {
        problems.push(slug + ": unknown class " + token);
      }
    }
    if (el.classes.includes("big") && !["ul", "ol", "p"].includes(el.tag))
      problems.push(slug + ": big only on ul, ol, p");
    if (el.classes.includes("answer") && stepOf(el.classes) < lastStep)
      problems.push(slug + ": answer must be the last step");
  }
  return problems;
}

function checkTags(slug: string, body: string): string[] {
  const tags = [...body.matchAll(/<(\/?)([a-zA-Z][\w-]*)/g)].map((match) =>
    match[2].toLowerCase(),
  );
  const outside = tags.filter((tag) => !catalogTags.has(tag));
  return [...new Set(outside)].map(
    (tag) => slug + ": tag outside the catalog <" + tag + ">",
  );
}

function checkPipes(slug: string, body: string): string[] {
  const text = body
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/g, "")
    .replace(/<[^>]+>/g, "");
  return (text.match(/\|/g) ?? []).length >= 2
    ? [slug + ": pipe table in text, write <table> or <pre>"]
    : [];
}

function checkPres(slug: string, body: string): string[] {
  return [...body.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/g)].flatMap(
    (match) => {
      if (/<[a-zA-Z]/.test(match[1]))
        return [slug + ": tags inside pre, write plain text"];
      const text = match[1]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
      const widest = Math.max(...text.split("\n").map((line) => line.length));
      return widest > maxPreWidth
        ? [slug + ": pre wider than " + maxPreWidth + "ch: " + widest]
        : [];
    },
  );
}

function checkSection(
  section: Section,
  index: number,
  catalog: Set<string>,
): string[] {
  const slug = attribute(section.attributes, "data-slug") ?? "#" + (index + 1);
  const problems: string[] = [];
  if (!/^[a-z0-9-]+$/.test(attribute(section.attributes, "data-slug") ?? ""))
    problems.push(slug + ": data-slug must be kebab-case");
  for (const match of section.attributes.matchAll(/([a-zA-Z-]+)="[^"]*"/g))
    if (match[1] !== "data-slug")
      problems.push(
        slug +
          ": only data-slug is written on a section, " +
          match[1] +
          " is set by runtime",
      );
  const heading = section.body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/);
  const opening = section.body.match(/<h2\b[^>]*>/);
  if (!opening) problems.push(slug + ": h2 is missing");
  else if (opening[0] !== "<h2>")
    problems.push(slug + ": h2 takes no attributes");
  else if (!heading || !heading[1].trim())
    problems.push(slug + ": h2 is empty");
  if (/style="/.test(section.body)) problems.push(slug + ": style attribute");
  if (/\bdata-wall="/.test(section.body))
    problems.push(
      slug + ": wall is placed by runtime, data-wall is not written",
    );
  return [
    ...problems,
    ...checkClasses(slug, section.body, catalog),
    ...checkTags(slug, section.body),
    ...checkPres(slug, section.body),
    ...checkPipes(slug, section.body),
    ...checkLimits(slug, section.body),
  ];
}

function checkSections(html: string): string[] {
  const sections = [
    ...html.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g),
  ].map((match): Section => ({ attributes: match[1], body: match[2] }));
  const catalog = catalogClasses();
  const slugs = sections.map((section) =>
    attribute(section.attributes, "data-slug"),
  );
  const duplicates = slugs.filter(
    (slug, index) => slugs.indexOf(slug) !== index,
  );
  const problems = sections.flatMap((section, index) =>
    checkSection(section, index, catalog),
  );
  duplicates.forEach((slug) => problems.push("duplicate slug: " + slug));
  return problems;
}

function checkWalls(html: string): string[] {
  const template = html.match(/<template id="walls">([\s\S]*?)<\/template>/);
  if (!template || !/data-wall="/.test(template[1]))
    return ["walls are missing: recreate the deck with deck.ts build"];
  return [];
}

export function checkDeck(file: string): string[] {
  const html = readFileSync(file, "utf8");
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const standards = /^<!doctype html>/i.test(html.trimStart())
    ? []
    : ["deck is not in standards mode: recreate it with deck.ts build"];
  return [
    ...standards,
    ...checkTheme(style),
    ...checkSections(html),
    ...checkWalls(html),
  ];
}
