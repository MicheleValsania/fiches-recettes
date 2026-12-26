import jsPDF from "jspdf";

import boldUrl from "../assets/pdf-fonts/Manrope-Bold.ttf?url";
import regularUrl from "../assets/pdf-fonts/Manrope-Regular.ttf?url";
import symbolsUrl from "../assets/pdf-fonts/Symbols.ttf?url";
import titleUrl from "../assets/pdf-fonts/Fraunces-Bold.ttf?url";
import { COLORS, PAGE, layoutSheet, type FontName, type Inline, type SheetBlock } from "./sheetLayout";

// PDF d'une fiche : le contenu vient de l'aperçu (FichePreview, une seule liste de ce qui s'affiche), la mise
// en page de sheetLayout.ts. C'est un vrai PDF de texte, pas une photo de l'écran : la photo sortait déformée et
// coupée sur les téléphones qui grossissent le texte.

const FONT_URLS = { regular: regularUrl, bold: boldUrl, title: titleUrl, symbols: symbolsUrl };
type FontKey = keyof typeof FONT_URLS;
let fontFiles: Promise<Array<[FontKey, string]>> | null = null;

async function loadFont([key, url]: [string, string]): Promise<[FontKey, string]> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Font ${key}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return [key as FontKey, btoa(binary)];
}

function loadFonts() {
  fontFiles ??= Promise.all(Object.entries(FONT_URLS).map(loadFont)).catch((error) => {
    // Réseau coupé : le prochain essai recommence.
    fontFiles = null;
    throw error;
  });
  return fontFiles;
}

/** Texte et mesure avec les polices de la fiche ; un caractère absent passe par la police de symboles. */
function createPen(doc: jsPDF) {
  const supported = {} as Record<FontKey, (code: number) => boolean>;
  for (const key of Object.keys(FONT_URLS) as FontKey[]) {
    doc.setFont(key, "normal");
    const metadata = doc.getFont().metadata as unknown as { characterToGlyph: (code: number) => number };
    supported[key] = (code) => Boolean(metadata.characterToGlyph(code));
  }
  const segments = (text: string, font: FontName): Array<[FontKey, string]> => {
    const parts: Array<[FontKey, string]> = [];
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0;
      const inFont = supported[font](code);
      const inSymbols = !inFont && code <= 0xffff && supported.symbols(code);
      if (!inFont && !inSymbols && /\p{Extended_Pictographic}/u.test(char)) continue; // émoji : décoratif
      // Autre caractère absent des deux : un signe visible, plutôt qu'une perte sans le dire.
      const [key, shown]: [FontKey, string] = inFont ? [font, char] : ["symbols", inSymbols ? char : "\uFFFD"];
      const last = parts[parts.length - 1];
      if (last?.[0] === key) last[1] += shown;
      else parts.push([key, shown]);
    }
    return parts;
  };
  const width = (key: FontKey, text: string, size: number) => {
    doc.setFont(key, "normal");
    doc.setFontSize(size);
    return doc.getTextWidth(text);
  };
  return {
    measure: (text: string, font: FontName, size: number) =>
      segments(text, font).reduce((sum, [key, part]) => sum + width(key, part, size), 0),
    write: (text: string, font: FontName, size: number, x: number, y: number) => {
      let cursor = x;
      for (const [key, part] of segments(text, font)) {
        const advance = width(key, part, size);
        doc.text(part, cursor, y);
        cursor += advance;
      }
    },
  };
}

// --- Lecture de l'aperçu ---

/** Accents composés, espaces insécables fines (dates en français) et caractères invisibles ramenés au texte simple. */
const cleanText = (text: string) =>
  text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u00A0\u2007\u202F]/g, " ").replace(/\u200B|\u200C|\u200D|\u2060|\uFE0E|\uFE0F|\uFEFF|\u00AD/g, "");

const TAG_COLORS: Record<string, { fill: string; color: string }> = {
  "fs-state--validated": { fill: "#e8f6ec", color: "#166534" },
  "fs-state": { fill: "#fff1cc", color: "#78350f" },
};

function readInline(node: Node, style: { bold?: boolean; color?: string } = {}): Inline[] {
  return Array.from(node.childNodes).flatMap((child): Inline[] => {
    if (child.nodeType === Node.TEXT_NODE) return child.textContent ? [{ text: cleanText(child.textContent), ...style }] : [];
    if (!(child instanceof Element) || child.classList.contains("no-print")) return [];
    if (child.classList.contains("preview-tag")) {
      return [{ text: cleanText(child.textContent ?? ""), color: COLORS.muted, tag: { border: "#d5dae1" } }];
    }
    const state = Object.keys(TAG_COLORS).find((name) => child.classList.contains(name));
    if (state) return [{ text: cleanText(child.textContent ?? ""), color: TAG_COLORS[state].color, tag: { fill: TAG_COLORS[state].fill } }];
    return readInline(child, {
      bold: style.bold || child.tagName === "STRONG",
      color: child.classList.contains("muted") ? COLORS.muted : style.color,
    });
  });
}

const textOf = (element: Element | null) => cleanText(element?.textContent ?? "").trim();
const all = (element: Element, selector: string) => Array.from(element.querySelectorAll(selector));

function readBlock(element: Element): SheetBlock[] {
  const { classList, tagName } = element;
  if (classList.contains("no-print")) return [];
  if (classList.contains("preview-header")) {
    const meta = element.querySelector(".preview-meta");
    return [
      {
        type: "header",
        title: textOf(element.querySelector(".preview-title")),
        meta: meta ? readInline(meta, { color: COLORS.muted }) : [],
        dates: all(element, ".preview-dates > *").map(textOf),
      },
    ];
  }
  if (classList.contains("foodcost")) {
    const details = element.querySelector("details");
    const style = { color: COLORS.cost };
    return [
      {
        type: "cost",
        label: textOf(element.querySelector(".foodcost-label")),
        value: textOf(element.querySelector(".foodcost-value")),
        totals: all(element, ".foodcost-sub").map((line) => readInline(line, style)),
        metrics: all(element, ".foodcost-metrics > div").map((cell): [string, string] => [
          textOf(cell.querySelector("dt")),
          textOf(cell.querySelector("dd")),
        ]),
        // Comme à l'écran : le détail des manques seulement s'il est ouvert.
        partial: details
          ? [
              readInline(details.querySelector("summary") ?? details, { ...style, bold: true }),
              ...(details.open
                ? all(details, ":scope > div, li").map((line) => [
                    ...(line.tagName === "LI" ? [{ text: "• ", ...style }] : []),
                    ...readInline(line, style),
                  ])
                : []),
            ]
          : [],
      },
    ];
  }
  if (classList.contains("preview-columns")) {
    return [{ type: "columns", columns: Array.from(element.children).map((column) => Array.from(column.children).flatMap(readBlock)) }];
  }
  if (tagName === "HR") return [{ type: "rule" }];
  if (tagName === "H2" || tagName === "H3") return [{ type: "heading", level: tagName === "H2" ? 2 : 3, inline: readInline(element) }];
  if (tagName === "OL" || tagName === "UL") {
    return [{ type: "list", ordered: tagName === "OL", items: Array.from(element.children).map((item) => readInline(item)) }];
  }
  if (element instanceof HTMLTableElement) {
    return [
      {
        type: "table",
        head: all(element, "thead th").map(textOf),
        rows: all(element, "tbody tr").map((row) =>
          Array.from(row.children).map((cell) =>
            readInline(cell, cell.classList.contains("cell-cost") ? { bold: true, color: COLORS.cost } : {})
          )
        ),
      },
    ];
  }
  // Tout le reste (notes, phrases) : du texte, pour qu'un futur ajout à l'aperçu ne disparaisse pas du PDF.
  return [{ type: "text", inline: readInline(element, classList.contains("muted") ? { color: COLORS.muted } : {}) }];
}

export async function renderElementToA4PdfBlob(element: HTMLElement): Promise<Blob> {
  const sheet = element.classList.contains("sheet") ? element : element.querySelector<HTMLElement>(".sheet") ?? element;
  const blocks = Array.from(sheet.children).flatMap(readBlock);

  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  for (const [key, data] of await loadFonts()) {
    doc.addFileToVFS(`${key}.ttf`, data);
    doc.addFont(`${key}.ttf`, key, "normal");
  }
  const pen = createPen(doc);
  const pages = layoutSheet(blocks, pen.measure);
  const title = blocks.find((block) => block.type === "header")?.title ?? "";
  if (title) doc.setProperties({ title });

  pages.forEach((items, index) => {
    if (index > 0) doc.addPage();
    for (const item of items) {
      if (item.kind === "text") {
        doc.setTextColor(item.color);
        pen.write(item.text, item.font, item.size, item.x, item.y);
      } else if (item.kind === "line") {
        doc.setLineWidth(0.25);
        doc.setDrawColor(item.color);
        doc.line(item.x1, item.y, item.x2, item.y);
      } else {
        doc.setLineWidth(0.25);
        if (item.fill) doc.setFillColor(item.fill);
        if (item.border) doc.setDrawColor(item.border);
        doc.roundedRect(item.x, item.y, item.w, item.h, item.radius, item.radius, item.fill && item.border ? "FD" : item.fill ? "F" : "S");
      }
    }
    if (pages.length > 1) {
      // Feuilles séparées en cuisine : chacune dit de quelle fiche elle vient.
      const y = PAGE.height - 7;
      const number = `${index + 1} / ${pages.length}`;
      const right = PAGE.width - PAGE.margin - pen.measure(number, "regular", 8);
      let name = title;
      while (name && pen.measure(name, "regular", 8) > right - PAGE.margin - 5) name = name.slice(0, -1);
      doc.setTextColor(COLORS.muted);
      pen.write(name, "regular", 8, PAGE.margin, y);
      pen.write(number, "regular", 8, right, y);
    }
  });
  return doc.output("blob");
}
