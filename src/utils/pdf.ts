import html2canvas from "html2canvas";
import jsPDF from "jspdf";

import { choosePageBreaks } from "./pageBreaks";

type SupplierOrderPdfLabels = {
  title: string;
  code: string;
  name: string;
  residual: string;
  toOrder: string;
};

type SupplierOrderPdfRow = {
  code: string;
  name: string;
};

// La fiche se dessine sur une feuille A4 de 210 mm (classe .sheet, 14 mm de marge intérieure).
// On la capture toujours à cette largeur, hors de l'écran : le PDF a la même échelle que
// l'impression, quelle que soit la taille de la fenêtre ou la « vue compacte ».
const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const SHEET_PADDING_MM = 14;
const CAPTURE_SCALE = 3;
// Éléments qu'une fin de page ne doit pas couper.
const UNBREAKABLE = "tr, li, p, h1, h2, h3, dt, dd, .foodcost, .preview-header, summary";
// Une fin de page juste après un titre le laisserait seul en bas de page.
const HEADINGS = "h1, h2, h3, .preview-section";

/** Copie de la fiche, posée hors écran sur une feuille A4 à sa vraie largeur. */
function mountA4Copy(element: HTMLElement) {
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-100000px";
  host.style.top = "0";
  host.style.width = `${A4_WIDTH_MM}mm`;
  host.style.background = "#ffffff";

  const source = element.classList.contains("sheet") ? element : element.querySelector<HTMLElement>(".sheet") ?? element;
  const sheet = source.cloneNode(true) as HTMLElement;
  sheet.style.width = `${A4_WIDTH_MM}mm`;
  sheet.style.minHeight = "0";
  sheet.style.margin = "0";
  sheet.style.border = "none";
  sheet.style.boxShadow = "none";
  // Sur téléphone (Safari iOS surtout), le navigateur grossit le texte d'un bloc plus large que
  // l'écran : les lignes se coupent comme si le texte était plus gros, mais html2canvas le dessine
  // à sa vraie taille, d'où des mots très espacés. On bloque ce grossissement sur la copie.
  host.style.setProperty("-webkit-text-size-adjust", "100%");
  host.style.setProperty("text-size-adjust", "100%");

  // html2canvas dessine mal <details> : on garde ce que l'écran montre (le résumé, et le
  // contenu seulement si le bloc est ouvert), en simples blocs.
  for (const details of Array.from(sheet.querySelectorAll("details"))) {
    const block = document.createElement("div");
    block.className = details.className;
    for (const child of Array.from(details.childNodes)) {
      if (child instanceof HTMLElement && child.tagName === "SUMMARY") {
        const summary = document.createElement("div");
        summary.className = `${child.className} pdf-summary`.trim();
        summary.innerHTML = child.innerHTML;
        block.appendChild(summary);
      } else if (details.open) {
        block.appendChild(child.cloneNode(true));
      }
    }
    details.replaceWith(block);
  }
  for (const hidden of Array.from(sheet.querySelectorAll(".no-print"))) hidden.remove();

  host.appendChild(sheet);
  document.body.appendChild(host);
  return { host, sheet };
}

/** Positions (en px CSS depuis le haut de la feuille) où une page peut se terminer. */
function breakCandidates(sheet: HTMLElement): { candidates: number[]; blocks: Array<[number, number]> } {
  const top = sheet.getBoundingClientRect().top;
  const blocks = Array.from(sheet.querySelectorAll<HTMLElement>(UNBREAKABLE)).map((el) => {
    const r = el.getBoundingClientRect();
    return [r.top - top, r.bottom - top] as [number, number];
  });
  const headingBottoms = new Set(
    Array.from(sheet.querySelectorAll<HTMLElement>(HEADINGS)).map((el) => Math.round(el.getBoundingClientRect().bottom - top))
  );
  const candidates = Array.from(sheet.querySelectorAll<HTMLElement>("*"))
    .map((el) => el.getBoundingClientRect().bottom - top)
    .filter((y) => !headingBottoms.has(Math.round(y)));
  return { candidates: [...new Set(candidates)].sort((a, b) => a - b), blocks };
}

export async function renderElementToA4PdfBlob(element: HTMLElement): Promise<Blob> {
  const { host, sheet } = mountA4Copy(element);
  try {
    await document.fonts?.ready;
    const pxPerMm = sheet.getBoundingClientRect().width / A4_WIDTH_MM;
    // Hauteur utile : la feuille porte déjà la marge du haut sur la première page ;
    // les suivantes reçoivent la même marge en haut et en bas.
    const firstPagePx = (A4_HEIGHT_MM - SHEET_PADDING_MM) * pxPerMm;
    const nextPagePx = (A4_HEIGHT_MM - 2 * SHEET_PADDING_MM) * pxPerMm;
    const totalPx = sheet.getBoundingClientRect().height;
    const { candidates, blocks } = breakCandidates(sheet);
    const breaks = choosePageBreaks(totalPx, firstPagePx, nextPagePx, candidates, blocks);

    // La copie est mise en page dans une fenêtre aussi large que la feuille, pas que l'écran :
    // ni règles « téléphone » du CSS, ni grossissement du texte, quel que soit l'appareil.
    const captureWindowWidth = Math.ceil(sheet.getBoundingClientRect().width) + 32;
    const canvas = await html2canvas(sheet, {
      scale: CAPTURE_SCALE,
      useCORS: true,
      backgroundColor: "#ffffff",
      windowWidth: Math.max(window.innerWidth, captureWindowWidth),
      onclone: (clonedDocument) => {
        for (const root of [clonedDocument.documentElement, clonedDocument.body]) {
          root.style.setProperty("-webkit-text-size-adjust", "100%");
          root.style.setProperty("text-size-adjust", "100%");
        }
      },
    });
    const ratio = canvas.height / totalPx; // px du canvas par px CSS

    const pdf = new jsPDF("p", "mm", "a4");
    const edges = [0, ...breaks, totalPx];
    for (let i = 0; i < edges.length - 1; i += 1) {
      const fromPx = Math.round(edges[i] * ratio);
      const toPx = Math.min(canvas.height, Math.round(edges[i + 1] * ratio));
      if (toPx <= fromPx) continue;
      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = toPx - fromPx;
      const ctx = slice.getContext("2d");
      if (!ctx) throw new Error("Cannot create PDF canvas context");
      ctx.drawImage(canvas, 0, fromPx, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
      if (i > 0) pdf.addPage();
      const topMm = i === 0 ? 0 : SHEET_PADDING_MM;
      pdf.addImage(
        slice.toDataURL("image/png"),
        "PNG",
        0,
        topMm,
        A4_WIDTH_MM,
        (slice.height * A4_WIDTH_MM) / canvas.width,
        undefined,
        "FAST"
      );
    }
    return pdf.output("blob") as Blob;
  } finally {
    host.remove();
  }
}

export async function exportElementToA4Pdf(
  element: HTMLElement,
  filename = "fiche-technique.pdf"
) {
  const blob = await renderElementToA4PdfBlob(element);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportSupplierOrderListPdf(
  rows: SupplierOrderPdfRow[],
  labels: SupplierOrderPdfLabels,
  meta: string,
  filename = "supplier-order.pdf"
) {
  const pdf = new jsPDF("p", "mm", "a4");
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 10;
  const contentWidth = pageWidth - margin * 2;
  const tableTopGap = 6;
  const baseRowHeight = 7;
  const headerHeight = 8;
  const colWidths = [
    contentWidth * 0.2,
    contentWidth * 0.45,
    contentWidth * 0.175,
    contentWidth * 0.175,
  ];

  const drawTableHeader = (y: number) => {
    const headers = [
      labels.code || "Supplier code",
      labels.name || "Product name",
      labels.residual || "Residual product",
      labels.toOrder || "New quantity to order",
    ];
    let x = margin;
    pdf.setTextColor(15, 23, 42);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10);
    for (let i = 0; i < headers.length; i += 1) {
      const w = colWidths[i];
      pdf.rect(x, y, w, headerHeight, "S");
      pdf.text(headers[i], x + 2, y + 5.2, { maxWidth: w - 4 });
      x += w;
    }
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    return y + headerHeight;
  };

  const drawPageTop = () => {
    pdf.setTextColor(15, 23, 42);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.text(labels.title, margin, margin + 4);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.setTextColor(51, 65, 85);
    pdf.text(meta, margin, margin + 10);
    pdf.setDrawColor(203, 213, 225);
    return drawTableHeader(margin + 10 + tableTopGap);
  };

  let y = drawPageTop();
  pdf.setTextColor(15, 23, 42);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);

  for (const row of rows) {
    const nameLines = pdf.splitTextToSize(row.name || "", colWidths[1] - 4);
    const rowHeight = Math.max(baseRowHeight, nameLines.length * 4 + 3);

    if (y + rowHeight > pageHeight - margin) {
      pdf.addPage();
      y = drawPageTop();
      pdf.setTextColor(15, 23, 42);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
    }

    let x = margin;
    const values = [row.code || "", row.name || "", "", ""];
    for (let i = 0; i < values.length; i += 1) {
      const w = colWidths[i];
      pdf.rect(x, y, w, rowHeight);
      if (i === 1) {
        pdf.text(nameLines, x + 2, y + 4.3);
      } else if (values[i]) {
        pdf.text(values[i], x + 2, y + 4.8, { maxWidth: w - 4 });
      }
      x += w;
    }
    y += rowHeight;
  }

  const blob = pdf.output("blob") as Blob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
