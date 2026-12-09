// Version texte du guide pour les assistants d'IA (NotebookLM, Claude, ChatGPT…).
// Générée à chaque build depuis public/guide/index.html, la seule source du guide :
//   node scripts/guide-to-markdown.mjs            → dist/guide/guide-fiches-recettes.md
// Le convertisseur ne couvre que les balises utilisées par le guide.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const GUIDE_URL = "https://fiches-recettes.netlify.app/guide/";
export const MARKDOWN_NAME = "guide-fiches-recettes.md";

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

function decode(text) {
  return text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity]);
}

/** Texte d'un fragment : gras, liens (relatifs rendus absolus), espaces normalisés. */
function inline(html) {
  return decode(
    html
      .replace(/<strong>([\s\S]*?)<\/strong>/g, "**$1**")
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_, href, label) => {
        const url = href.startsWith("#") ? `${GUIDE_URL}${href}` : new URL(href, GUIDE_URL).href;
        return `[${label}](${url})`;
      })
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function table(html) {
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<t[hd]>([\s\S]*?)<\/t[hd]>/g)].map((cell) => inline(cell[1]).replace(/\|/g, "\\|"))
  );
  if (!rows.length) return "";
  const [head, ...body] = rows;
  return [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...body.map((cells) => `| ${cells.join(" | ")} |`),
  ].join("\n");
}

function list(html, ordered) {
  return [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)]
    .map((item, index) => `${ordered ? `${index + 1}.` : "-"} ${inline(item[1])}`)
    .join("\n");
}

export function guideToMarkdown(html) {
  const main = html.match(/<main>([\s\S]*?)<\/main>/)?.[1] ?? "";
  const content = main
    .replace(/<header>[\s\S]*?<\/header>/, "")
    .replace(/<nav [\s\S]*?<\/nav>/, "")
    .replace(/<div class="no-ai"[\s\S]*?<\/div>/g, "")
    .replace(/<footer>[\s\S]*?<\/footer>/, "");
  const blocks = [];
  const pattern = /<(h[123])[^>]*>([\s\S]*?)<\/\1>|<p(?:\s[^>]*)?>([\s\S]*?)<\/p>|<(ul|ol)>([\s\S]*?)<\/\4>|<table>([\s\S]*?)<\/table>|<pre>([\s\S]*?)<\/pre>/g;
  for (const m of content.matchAll(pattern)) {
    if (m[1]) blocks.push(`${"#".repeat(Number(m[1][1]))} ${inline(m[2])}`);
    else if (m[3] !== undefined) blocks.push(inline(m[3]));
    else if (m[4]) blocks.push(list(m[5], m[4] === "ol"));
    else if (m[6]) blocks.push(table(m[6]));
    else if (m[7]) blocks.push("```\n" + decode(m[7]).trim() + "\n```");
  }
  const header = `> Version texte du guide Fiches-Recettes, à jour à la date du téléchargement. Version en ligne : ${GUIDE_URL}`;
  return [blocks[0], header, ...blocks.slice(1)].filter(Boolean).join("\n\n") + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const html = fs.readFileSync(path.join(root, "public/guide/index.html"), "utf8");
  const outDir = path.join(root, "dist/guide");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, MARKDOWN_NAME), guideToMarkdown(html));
  console.log(`dist/guide/${MARKDOWN_NAME}`);
}
