import { readFileSync } from "node:fs";

type Direction = "right" | "left";
type Align = "left" | "right";
type Variant = { text: string; cls: string };
type Column = { width: number; align?: Align };
type Item =
  | { kind: "text"; row: number; col: number; text: string; cls?: string }
  | { kind: "variants"; row: number; col: number; variants: Variant[] }
  | {
      kind: "box";
      row: number;
      col: number;
      width: number;
      title: string;
      lines?: string[];
      cls?: string;
    }
  | {
      kind: "arrow";
      row: number;
      col: number;
      length: number;
      direction: Direction;
      cls?: string;
    }
  | { kind: "rule"; row: number; col: number; length: number; cls?: string }
  | {
      kind: "table";
      row: number;
      col: number;
      columns: Column[];
      head?: string[];
      rows: string[][];
      cls?: string;
      headCls?: string;
    };
type ChainItem = {
  title: string;
  lines?: string[];
  out?: string;
  cls?: string;
};
type RoundItem = {
  name: string;
  title: string;
  lines?: string[];
  out: string;
  cls?: string;
};
type Branch = { label: string; title: string; lines?: string[]; cls?: string };
type Composite =
  | { kind: "pipeline"; row: number; col: number; items: ChainItem[] }
  | { kind: "rounds"; row: number; col: number; items: RoundItem[] }
  | {
      kind: "tree";
      row: number;
      col: number;
      question: string;
      questionCls?: string;
      forkCls?: string;
      branches: Branch[];
      verdict?: string;
      verdictCls?: string;
    };
type Spec = {
  rows: number;
  cols: number;
  label: string;
  items: (Item | Composite)[];
};
type Cell = Variant[] | null;
type Grid = Cell[][];

function fail(message: string): never {
  process.stderr.write(message + "\n");
  process.exit(1);
}

function parseSpec(source: string): Spec {
  const spec = JSON.parse(source) as Partial<Spec>;
  if (!spec.rows || !spec.cols || !Array.isArray(spec.items) || !spec.label) {
    fail("spec needs rows, cols, label and items");
  }
  return spec as Spec;
}

function emptyGrid(spec: Spec): Grid {
  return Array.from({ length: spec.rows }, () =>
    Array.from({ length: spec.cols }, () => null),
  );
}

function paint(
  grid: Grid,
  row: number,
  col: number,
  text: string,
  cls: string,
): void {
  [...text].forEach((char, offset) => {
    if (char === " ") return;
    const line = grid[row];
    if (!line || col + offset >= line.length) {
      fail(
        "out of bounds: row " + row + " col " + (col + offset) + ": " + text,
      );
    }
    (line[col + offset] = line[col + offset] || []).push({ text: char, cls });
  });
}

function alignText(text: string, column: Column): string {
  const padded =
    column.align === "right"
      ? " ".repeat(column.width) + text
      : text + " ".repeat(column.width);
  return padded.slice(-column.width);
}

function paintTable(grid: Grid, item: Extract<Item, { kind: "table" }>): void {
  const gap = 2;
  const line = (cells: string[], cls: string, row: number) =>
    cells.reduce((col, cell, index) => {
      paint(grid, row, col, alignText(cell, item.columns[index]), cls);
      return col + item.columns[index].width + gap;
    }, item.col);
  let row = item.row;
  if (item.head) {
    line(item.head, item.headCls ?? "dim", row);
    paint(
      grid,
      row + 1,
      item.col,
      item.columns
        .map((column) => "-".repeat(column.width))
        .join(" ".repeat(gap)),
      "ln",
    );
    row += 2;
  }
  item.rows.forEach((cells) => line(cells, item.cls ?? "", row++));
}

const gap = 3;
const minWidth = 15;

function chainWidth(
  titles: string[],
  lines: string[][],
  extras: string[] = [],
): number {
  return Math.max(
    minWidth,
    ...titles.map(
      (title, i) =>
        Math.max(
          title.length,
          ...lines[i].map((line) => line.length),
          extras[i]?.length ?? 0,
        ) + 4,
    ),
  );
}

function paintChain(
  grid: Grid,
  kind: "pipeline" | "rounds",
  row: number,
  col: number,
  items: (ChainItem & { name?: string })[],
): void {
  const prefix = kind === "rounds" ? "результат: " : "";
  const width = chainWidth(
    items.map((item) => item.title),
    items.map((item) => item.lines ?? []),
    items.map((item) => prefix + (item.out ?? "")),
  );
  const depth = Math.max(0, ...items.map((item) => (item.lines ?? []).length));
  items.forEach((item, index) => {
    const cls = item.cls ?? "";
    const column = col + index * (width + gap);
    const top = row + (kind === "rounds" ? 1 : 0);
    const lines = [
      ...(item.lines ?? []),
      ...Array(depth - (item.lines ?? []).length).fill(""),
    ];
    if (kind === "rounds")
      paint(grid, row, column + 2, item.name ?? "", cls + " dim");
    paintItem(grid, {
      kind: "box",
      row: top,
      col: column,
      width,
      title: item.title,
      lines,
      cls,
    });
    if (index > 0)
      paintItem(grid, {
        kind: "arrow",
        row: top + 1,
        col: column - gap,
        length: gap,
        direction: "right",
        cls: cls + " gold",
      });
    const below = top + 3 + depth;
    const out = item.out ?? "";
    if (kind === "pipeline") {
      paint(grid, below, column + Math.floor(width / 2), "|", cls + " ln");
      paint(
        grid,
        below + 1,
        column + Math.floor(width / 2),
        "v",
        cls + " gold",
      );
      paint(
        grid,
        below + 2,
        column + Math.floor((width - out.length) / 2),
        out,
        cls + " hl",
      );
    } else {
      paint(grid, below, column + 2, "результат: " + out, cls + " dim");
    }
  });
}

function paintTree(
  grid: Grid,
  item: Extract<Composite, { kind: "tree" }>,
): void {
  const branches = item.branches;
  const width = chainWidth(
    branches.map((branch) => branch.title),
    branches.map((branch) => branch.lines ?? []),
  );
  const centers = branches.map(
    (_, index) => item.col + index * (width + gap) + Math.floor(width / 2),
  );
  const middle = Math.floor((centers[0] + centers[centers.length - 1]) / 2);
  paint(
    grid,
    item.row,
    middle - Math.floor(item.question.length / 2),
    item.question,
    item.questionCls ?? "hl",
  );
  const fork = item.forkCls ?? "";
  paint(grid, item.row + 1, middle, "|", fork + " ln");
  paint(
    grid,
    item.row + 2,
    centers[0],
    "+".padEnd(middle - centers[0], "-") +
      "+".padEnd(centers[centers.length - 1] - middle, "-") +
      "+",
    fork + " ln",
  );
  const depth = Math.max(
    0,
    ...branches.map((branch) => (branch.lines ?? []).length),
  );
  branches.forEach((branch, index) => {
    paint(grid, item.row + 3, centers[index], "|", fork + " ln");
    paint(grid, item.row + 3, centers[index] + 2, branch.label, fork + " dim");
    const lines = [
      ...(branch.lines ?? []),
      ...Array(depth - (branch.lines ?? []).length).fill(""),
    ];
    paintItem(grid, {
      kind: "box",
      row: item.row + 4,
      col: centers[index] - Math.floor(width / 2),
      width,
      title: branch.title,
      lines,
      cls: branch.cls ?? "",
    });
  });
  if (item.verdict) {
    paint(
      grid,
      item.row + 7 + depth,
      item.col,
      item.verdict,
      item.verdictCls ?? "gold",
    );
  }
}

function paintItem(grid: Grid, item: Item | Composite): void {
  switch (item.kind) {
    case "text":
      return paint(grid, item.row, item.col, item.text, item.cls ?? "");
    case "variants":
      return item.variants.forEach((variant) =>
        paint(grid, item.row, item.col, variant.text, variant.cls),
      );
    case "box": {
      const frame = "+" + "-".repeat(item.width - 2) + "+";
      const inner = "|" + " ".repeat(item.width - 2) + "|";
      const cls = item.cls ?? "";
      const lines = item.lines ?? [];
      [item.title, ...lines].forEach((line) => {
        if (line.length > item.width - 2)
          fail("box line wider than " + (item.width - 2) + ": " + line);
      });
      paint(grid, item.row, item.col, frame, cls + " ln");
      paint(grid, item.row + 1, item.col, inner, cls + " ln");
      paint(
        grid,
        item.row + 1,
        item.col + 1 + Math.floor((item.width - 2 - item.title.length) / 2),
        item.title,
        cls + " hl",
      );
      lines.forEach((line, index) => {
        paint(grid, item.row + 2 + index, item.col, inner, cls + " ln");
        paint(grid, item.row + 2 + index, item.col + 1, line, cls);
      });
      paint(grid, item.row + 2 + lines.length, item.col, frame, cls + " ln");
      return;
    }
    case "arrow": {
      const shaft = "-".repeat(item.length - 1);
      return paint(
        grid,
        item.row,
        item.col,
        item.direction === "right" ? shaft + ">" : "<" + shaft,
        item.cls ?? "",
      );
    }
    case "rule":
      return paint(
        grid,
        item.row,
        item.col,
        "-".repeat(item.length),
        item.cls ?? "ln",
      );
    case "table":
      return paintTable(grid, item);
    case "pipeline":
      return paintChain(grid, "pipeline", item.row, item.col, item.items);
    case "rounds":
      return paintChain(grid, "rounds", item.row, item.col, item.items);
    case "tree":
      return paintTree(grid, item);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

type Group = { key: string; classes: string[]; texts: string[] };

function startGroup(cell: Cell): Group {
  const key = cell ? cell.map((variant) => variant.cls).join("|") : "";
  return {
    key,
    classes: cell ? cell.map((variant) => variant.cls) : [],
    texts: cell ? cell.map(() => "") : [""],
  };
}

function renderGroup(group: Group): string {
  if (!group.classes.length) return escapeHtml(group.texts[0]);
  return group.classes
    .map(
      (cls, index) =>
        '<span class="' +
        cls +
        '">' +
        escapeHtml(group.texts[index]) +
        "</span>",
    )
    .join("");
}

function renderLine(line: Cell[]): string {
  const cells = line.slice();
  while (cells.length && !cells[cells.length - 1]) cells.pop();
  if (!cells.length) return " ";
  const groups: Group[] = [];
  for (const cell of cells) {
    const last = groups[groups.length - 1];
    if (
      !last ||
      last.key !== (cell ? cell.map((variant) => variant.cls).join("|") : "")
    )
      groups.push(startGroup(cell));
    const group = groups[groups.length - 1];
    if (cell)
      cell.forEach((variant, index) => (group.texts[index] += variant.text));
    else group.texts[0] += " ";
  }
  return groups.map(renderGroup).join("");
}

function render(spec: Spec): string {
  const grid = emptyGrid(spec);
  spec.items.forEach((item) => paintItem(grid, item));
  const kinds = ["box", "arrow", "pipeline", "rounds", "tree"];
  const kind = spec.items.some((item) => kinds.includes(item.kind))
    ? "flow dia"
    : "flow";
  return (
    '<pre class="' +
    kind +
    '" aria-label="' +
    escapeHtml(spec.label) +
    '">\n' +
    grid.map(renderLine).join("\n") +
    "\n</pre>\n"
  );
}

const source =
  process.argv[2] && process.argv[2] !== "-"
    ? readFileSync(process.argv[2], "utf8")
    : readFileSync(0, "utf8");
process.stdout.write(render(parseSpec(source)));
