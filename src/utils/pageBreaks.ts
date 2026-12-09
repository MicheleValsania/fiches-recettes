// Découpage d'une fiche en pages A4, sans couper une ligne de tableau ni un paragraphe.
// Toutes les mesures sont en px CSS depuis le haut de la feuille.

/** Fins de page : la plus basse possible qui ne coupe ni une ligne ni un bloc insécable. */
export function choosePageBreaks(
  totalHeight: number,
  firstPageHeight: number,
  pageHeight: number,
  candidates: number[],
  blocks: Array<[number, number]>
): number[] {
  const breaks: number[] = [];
  let start = 0;
  let limit = firstPageHeight;
  while (start + limit < totalHeight) {
    const max = start + limit;
    const crosses = (y: number) => blocks.some(([a, b]) => a < y - 0.5 && b > y + 0.5);
    const best = [...candidates].reverse().find((y) => y <= max && y > start + limit * 0.5 && !crosses(y));
    const end = best ?? max;
    breaks.push(end);
    start = end;
    limit = pageHeight;
  }
  return breaks;
}
