// Bibliothèque des fiches : filtre (titre, catégorie), tri et suggestions de recherche.

export type LibrarySort = "updated" | "alphabetical" | "publication";

type LibraryItem = { title?: string; category?: string; createdAt: string; updatedAt: string };

/** Fiches qui contiennent le titre et la catégorie cherchés (sans casse), dans l'ordre demandé. */
export function orderLibrary<T extends LibraryItem>(
  items: T[],
  { query, categoryQuery, sort }: { query: string; categoryQuery: string; sort: LibrarySort }
): T[] {
  const titleQuery = query.trim().toLowerCase();
  const category = categoryQuery.trim().toLowerCase();
  const filtered =
    !titleQuery && !category
      ? [...items]
      : items.filter(
          (item) =>
            (!titleQuery || item.title?.toLowerCase().includes(titleQuery)) &&
            (!category || item.category?.toLowerCase().includes(category))
        );
  if (sort === "alphabetical") return filtered.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  if (sort === "publication") return filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return filtered.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

const distinctSorted = (values: Array<string | undefined>) =>
  Array.from(new Set(values.map((v) => v?.trim()).filter((v): v is string => Boolean(v)))).sort((a, b) => a.localeCompare(b));

export const libraryTitles = (items: LibraryItem[]) => distinctSorted(items.map((i) => i.title));
export const libraryCategories = (items: LibraryItem[]) => distinctSorted(items.map((i) => i.category));
