// Mise en page A4 d'une fiche, en millimètres : des blocs de contenu deviennent des pages de textes et de traits.
// Aucune mesure ne vient de l'écran : le résultat est le même sur un téléphone et sur un ordinateur.
// La lecture de l'aperçu et le dessin du PDF sont dans sheetPdf.ts.

export type FontName = "regular" | "bold" | "title";
export type Inline = { text: string; bold?: boolean; color?: string; tag?: { fill?: string; border?: string } };
export type SheetBlock =
  | { type: "header"; title: string; meta: Inline[]; dates: string[] }
  | { type: "cost"; label: string; value: string; totals: Inline[][]; metrics: Array<[string, string]>; partial: Inline[][] }
  | { type: "rule" }
  | { type: "heading"; level: 2 | 3; inline: Inline[] }
  | { type: "text"; inline: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "table"; head: string[]; rows: Inline[][][] }
  | { type: "columns"; columns: SheetBlock[][] };

export type DrawItem =
  | { kind: "text"; x: number; y: number; text: string; font: FontName; size: number; color: string }
  | { kind: "line"; x1: number; x2: number; y: number; color: string }
  | { kind: "box"; x: number; y: number; w: number; h: number; radius: number; fill?: string; border?: string };
export type Page = DrawItem[];

/** Largeur d'un texte en mm, à une taille donnée en points. */
export type Measure = (text: string, font: FontName, size: number) => number;

export const PAGE = { width: 210, height: 297, margin: 14 };
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
const BOTTOM = PAGE.height - PAGE.margin;
const PT = 25.4 / 72;
const LINE_HEIGHT = 1.4;
const BODY = 10;
const SMALL = 8.5;

export const COLORS = { text: "#0f172a", muted: "#64748b", cost: "#9a3412", rule: "#dbe2ea", row: "#eef2f6" };

const lineHeight = (size: number) => size * PT * LINE_HEIGHT;
/** Distance entre le haut d'une ligne et la base des lettres. */
const baseline = (size: number) => size * PT * 1.06;

/** Un morceau à dessiner d'un seul tenant : hauteur, puis dessin à la position donnée. */
type Chunk = { height: number; draw: (x: number, y: number) => DrawItem[]; keepWithNext?: boolean };

type Word = { text: string; width: number; font: FontName; size: number; color: string; tag?: Inline["tag"]; space: boolean };

function wrapInline(inline: Inline[], width: number, size: number, measure: Measure, font: FontName = "regular"): Word[][] {
  const lines: Word[][] = [[]];
  let used = 0;
  const newLine = () => {
    lines.push([]);
    used = 0;
  };
  const push = (word: Word) => {
    if (word.space && used === 0) return;
    if (!word.space && used > 0 && used + word.width > width + 0.01) newLine();
    lines[lines.length - 1].push(word);
    used += word.width;
  };
  for (const run of inline) {
    const face: FontName = run.bold && font === "regular" ? "bold" : font;
    const color = run.color ?? COLORS.text;
    if (run.tag) {
      const tagSize = Math.min(size, 7.5);
      const text = run.text.trim();
      push({ text, width: measure(text, "regular", tagSize) + 4.5, font: "regular", size: tagSize, color, tag: run.tag, space: false });
      continue;
    }
    for (const token of run.text.split(/(\n|[^\S\n]+)/)) {
      if (!token) continue;
      if (token === "\n") {
        newLine();
        continue;
      }
      const space = !token.trim();
      const word = (text: string): Word => ({ text, width: measure(text, face, size), font: face, size, color, space });
      const whole = word(space ? " " : token);
      if (space || whole.width <= width) {
        push(whole);
        continue;
      }
      // Mot plus large que la colonne : on le coupe plutôt que de le laisser sortir.
      let part = "";
      for (const char of token) {
        if (part && measure(part + char, face, size) > width) {
          push(word(part));
          part = "";
        }
        part += char;
      }
      push(word(part));
    }
  }
  return lines;
}

function drawLine(words: Word[], size: number, x: number, y: number): DrawItem[] {
  const items: DrawItem[] = [];
  let cursor = x;
  for (const word of words) {
    if (word.tag) {
      const height = word.size * PT * 1.5;
      const top = y + (lineHeight(size) - height) / 2;
      items.push({ kind: "box", x: cursor + 1, y: top, w: word.width - 1.5, h: height, radius: height / 2, ...word.tag });
      items.push({ kind: "text", x: cursor + 2.5, y: top + word.size * PT * 1.08, text: word.text, font: word.font, size: word.size, color: word.color });
    } else if (!word.space) {
      items.push({ kind: "text", x: cursor, y: y + baseline(size), text: word.text, font: word.font, size, color: word.color });
    }
    cursor += word.width;
  }
  return items;
}

function textChunks(inline: Inline[], width: number, size: number, measure: Measure, options: { font?: FontName; after?: number; dx?: number } = {}): Chunk[] {
  const { font = "regular", after = 0, dx = 0 } = options;
  const lines = wrapInline(inline, width - dx, size, measure, font);
  return lines.map((words, index) => ({
    height: lineHeight(size) + (index === lines.length - 1 ? after : 0),
    draw: (x, y) => drawLine(words, size, x + dx, y),
    // Ni première ligne seule en bas de page, ni dernière ligne seule en haut de la suivante.
    keepWithNext: lines.length > 1 && (index === 0 || index === lines.length - 2),
  }));
}

/** Largeurs de colonnes : chacune tient son mot le plus long, le reste va aux textes longs. */
function columnWidths(cells: Inline[][][], width: number, padding: number, measure: Measure): number[] {
  const count = Math.max(...cells.map((row) => row.length));
  const min = new Array<number>(count).fill(0);
  const max = new Array<number>(count).fill(0);
  for (const row of cells) {
    row.forEach((cell, index) => {
      const [line = []] = wrapInline(cell, Infinity, BODY, measure);
      max[index] = Math.max(max[index], line.reduce((sum, word) => sum + word.width, 0) + padding);
      min[index] = Math.max(min[index], ...line.map((word) => word.width + padding));
    });
  }
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  if (sum(max) <= width) return max.map((value) => value + (width - sum(max)) / count);
  if (sum(min) >= width) return min.map((value) => (value * width) / sum(min));
  const stretch = (width - sum(min)) / (sum(max) - sum(min));
  return min.map((value, index) => value + (max[index] - value) * stretch);
}

function rowChunk(cells: Inline[][], widths: number[], measure: Measure, color: string, padding: number): Chunk {
  const wrapped = cells.map((cell, index) => wrapInline(cell, widths[index] - padding, BODY, measure));
  const height = Math.max(...wrapped.map((lines) => lines.length)) * lineHeight(BODY) + 2 * 1.2;
  return {
    height,
    draw: (x, y) => {
      const items: DrawItem[] = [{ kind: "line", x1: x, x2: x + widths.reduce((a, b) => a + b, 0), y: y + height, color }];
      let left = x;
      wrapped.forEach((lines, index) => {
        lines.forEach((words, line) => items.push(...drawLine(words, BODY, left, y + 1.2 + line * lineHeight(BODY))));
        left += widths[index];
      });
      return items;
    },
  };
}

function stack(chunks: Chunk[]): Chunk {
  return {
    height: chunks.reduce((sum, chunk) => sum + chunk.height, 0),
    draw: (x, y) => {
      let top = y;
      return chunks.flatMap((chunk) => {
        const items = chunk.draw(x, top);
        top += chunk.height;
        return items;
      });
    },
  };
}

const gap = (height: number): Chunk => ({ height, draw: () => [] });

function headerChunk(block: Extract<SheetBlock, { type: "header" }>, measure: Measure): Chunk {
  const datesWidth = Math.max(0, ...block.dates.map((date) => measure(date, "regular", SMALL)));
  const left = stack([
    ...textChunks([{ text: block.title }], CONTENT_WIDTH - datesWidth - 6, 19, measure, { font: "title", after: 1 }),
    ...textChunks(block.meta, CONTENT_WIDTH - datesWidth - 6, BODY, measure),
  ]);
  return {
    height: Math.max(left.height, block.dates.length * lineHeight(SMALL)) + 3,
    draw: (x, y) => [
      ...left.draw(x, y),
      ...block.dates.map((date, index): DrawItem => ({
        kind: "text",
        x: x + CONTENT_WIDTH - measure(date, "regular", SMALL),
        y: y + index * lineHeight(SMALL) + baseline(SMALL),
        text: date,
        font: "regular",
        size: SMALL,
        color: COLORS.muted,
      })),
    ],
  };
}

function costChunks(block: Extract<SheetBlock, { type: "cost" }>, measure: Measure): Chunk[] {
  const pad = 4;
  const inner = CONTENT_WIDTH - 2 * pad;
  const parts = [
    ...textChunks([{ text: block.label.toLocaleUpperCase(), color: COLORS.cost }], inner, SMALL, measure),
    ...textChunks([{ text: block.value, bold: true, color: COLORS.cost }], inner, 15, measure),
  ];
  parts.push(...block.totals.flatMap((line) => textChunks(line, inner, 9, measure)));
  if (block.metrics.length) {
    const width = inner / 4;
    const cells = block.metrics.map(([name, value]) =>
      stack([
        ...textChunks([{ text: name, color: COLORS.cost }], width - 3, 7.5, measure),
        ...textChunks([{ text: value, bold: true, color: COLORS.cost }], width - 3, 11, measure),
      ])
    );
    parts.push(gap(2), {
      height: Math.max(...cells.map((cell) => cell.height)),
      draw: (x, y) => cells.flatMap((cell, index) => cell.draw(x + index * width, y)),
    });
  }
  if (block.partial.length) parts.push(gap(1), ...block.partial.flatMap((line) => textChunks(line, inner, SMALL, measure)));

  const content = stack(parts);
  const height = content.height + 2 * 3;
  // Une très longue liste de manques ne tient pas dans un cadre : elle continue alors sans cadre.
  if (height > (BOTTOM - PAGE.margin) * 0.8) return [...parts, gap(3)];
  return [
    {
      height: height + 3,
      draw: (x, y) => [
        { kind: "box", x, y, w: CONTENT_WIDTH, h: height, radius: 3, fill: "#fff1e3", border: "#fbd3b0" },
        ...content.draw(x + pad, y + 3),
      ],
    },
  ];
}

function listChunks(block: Extract<SheetBlock, { type: "list" }>, width: number, measure: Measure): Chunk[] {
  const indent = block.ordered ? measure(`${block.items.length}.`, "bold", BODY) + 2 : 4;
  return block.items.flatMap((item, index) => {
    const chunks = textChunks(item, width, BODY, measure, { dx: indent, after: block.ordered ? 1.4 : 0.6 });
    const [first] = chunks;
    const draw = first.draw;
    chunks[0] = {
      ...first,
      draw: (x, y) => [
        { kind: "text", x, y: y + baseline(BODY), text: block.ordered ? `${index + 1}.` : "•", font: "bold", size: BODY, color: COLORS.muted },
        ...draw(x, y),
      ],
    };
    return chunks;
  });
}

function blockChunks(block: Exclude<SheetBlock, { type: "table" | "columns" }>, width: number, measure: Measure): Chunk[] {
  switch (block.type) {
    case "header":
      return [headerChunk(block, measure)];
    case "cost":
      return costChunks(block, measure);
    case "rule":
      return [{ height: 4, draw: (x, y) => [{ kind: "line", x1: x, x2: x + width, y: y + 2, color: COLORS.rule }], keepWithNext: true }];
    case "heading":
      return textChunks(block.inline.map((run) => ({ bold: true, ...run })), width, block.level === 2 ? 13 : 11.5, measure, { after: 1 }).map((chunk) => ({
        ...chunk,
        keepWithNext: true,
      }));
    case "text":
      return textChunks(block.inline, width, BODY, measure, { after: 1 });
    case "list":
      return listChunks(block, width, measure);
  }
}

export function layoutSheet(blocks: SheetBlock[], measure: Measure): Page[] {
  const pages: Page[] = [[]];
  let y = PAGE.margin;
  const newPage = () => {
    pages.push([]);
    y = PAGE.margin;
  };

  /** Pose les morceaux dans l'ordre ; un groupe « à garder avec la suite » change de page ensemble. */
  const place = (chunks: Chunk[], onNewPage?: () => void) => {
    let index = 0;
    while (index < chunks.length) {
      let end = index;
      while (end < chunks.length - 1 && chunks[end].keepWithNext) end += 1;
      const group = chunks.slice(index, end + 1);
      const height = group.reduce((sum, chunk) => sum + chunk.height, 0);
      if (y + height > BOTTOM && y > PAGE.margin && height <= BOTTOM - PAGE.margin) {
        newPage();
        onNewPage?.();
      }
      for (const chunk of group) {
        if (y + chunk.height > BOTTOM && y > PAGE.margin) {
          newPage();
          onNewPage?.();
        }
        pages[pages.length - 1].push(...chunk.draw(PAGE.margin, y));
        y += chunk.height;
      }
      index = end + 1;
    }
  };

  // Un titre attend le bloc suivant : il ne reste jamais seul en bas de page.
  let waiting: Chunk[] = [];
  for (const block of blocks) {
    if (block.type === "table") {
      const padding = 2.5;
      const head = block.head.map((text): Inline[] => [{ text, bold: true }]);
      const widths = columnWidths([head, ...block.rows], CONTENT_WIDTH, padding, measure);
      const headChunk = rowChunk(head, widths, measure, COLORS.rule, padding);
      const rows = block.rows.map((row) => rowChunk(row, widths, measure, COLORS.row, padding));
      // Le titre des colonnes ne reste pas seul en bas de page, et revient en haut des suivantes.
      place([...waiting, { ...headChunk, keepWithNext: true }, ...rows.slice(0, 1)]);
      place(rows.slice(1), () => {
        pages[pages.length - 1].push(...headChunk.draw(PAGE.margin, y));
        y += headChunk.height;
      });
      waiting = [];
      continue;
    }
    if (block.type === "columns") {
      const width = (CONTENT_WIDTH - 6) / block.columns.length;
      const inner = (column: SheetBlock[], columnWidth: number) =>
        column.flatMap((item) => (item.type === "table" || item.type === "columns" ? [] : blockChunks(item, columnWidth, measure)));
      const sides = block.columns.map((column) => stack(inner(column, width)));
      const height = Math.max(...sides.map((side) => side.height));
      if (height <= (BOTTOM - PAGE.margin) / 2) {
        place([...waiting, { height, draw: (x, top) => sides.flatMap((side, index) => side.draw(x + index * (width + 6), top)) }]);
      } else {
        // Trop long pour rester côte à côte : les colonnes se suivent.
        place([...waiting, ...block.columns.flatMap((column) => inner(column, CONTENT_WIDTH))]);
      }
      waiting = [];
      continue;
    }
    const chunks = blockChunks(block, CONTENT_WIDTH, measure);
    if (block.type === "rule" || block.type === "heading") waiting.push(...chunks);
    else {
      place([...waiting, ...chunks]);
      waiting = [];
    }
  }
  place(waiting);
  return pages;
}
