/**
 * Reduces the tag list by merging variants and hiding the rarely used ones.
 *
 * @module
 */

/** Different names for the same thing. The key is the variant; the value, the name it is grouped under. */
const ALIASES: Record<string, string> = {
  "artificial-intelligence": "ai",
  "cascading-style-sheets": "css",
  "command-line-interface": "cli",
  "command-line-tool": "cli",
  js: "javascript",
  nextjs: "next.js",
  nodejs: "node.js",
  tailwind: "tailwind-css",
  ts: "typescript",
  typeface: "font",
  "user-interface": "ui",
};

/**
 * Shared key of the variants: "fonts", "font" and "typefaces" have the same one.
 *
 * @param tag - Normalized tag.
 * @returns The name of its group.
 */
function groupOf(tag: string): string {
  const singular = tag.length > 4 && /[^siu]s$/.test(tag) ? tag.slice(0, -1) : tag;
  return Object.hasOwn(ALIASES, singular) ? ALIASES[singular]! : Object.hasOwn(ALIASES, tag) ? ALIASES[tag]! : singular;
}

/** Tags of a bookmark: the visible ones and the hidden ones that only work for searching. */
export interface TaggedRow {
  id: number;
  tags: string[];
  keywords: string[];
}

/**
 * Builds a function that maps a tag to the variant the library uses most. With no variant, the tag stays the same.
 *
 * @param library - Tags in use, with their counts.
 * @returns The mapping function.
 */
export function canonicalizer(library: { name: string; count: number }[]): (tag: string) => string {
  const best = new Map<string, { name: string; count: number }>();
  for (const tag of library) {
    const group = groupOf(tag.name);
    if (tag.count > (best.get(group)?.count ?? 0)) best.set(group, tag);
  }
  return (tag) => best.get(groupOf(tag))?.name ?? tag;
}

/**
 * Merges variants and keeps only the tags present in at least `min` bookmarks.
 * What leaves tags moves to keywords: nothing is lost.
 *
 * @param rows - Every bookmark with its tags.
 * @param min - Fewest bookmarks a tag needs to stay visible.
 * @returns Tag counts before and after, how many bookmarks would end up without tags, and the rows to write.
 */
export function tidy(rows: TaggedRow[], min: number) {
  const raw = new Map<string, number>();
  for (const { tags } of rows) for (const tag of tags) raw.set(tag, (raw.get(tag) ?? 0) + 1);
  const canonical = canonicalizer([...raw].map(([name, count]) => ({ name, count })));

  const merged = rows.map(({ tags }) => [...new Set(tags.map(canonical))]);
  const counts = new Map<string, number>();
  for (const tags of merged) for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);

  const changed: TaggedRow[] = [];
  let untagged = 0;
  rows.forEach((row, i) => {
    const tags = merged[i]!.filter((tag) => counts.get(tag)! >= min);
    if (row.tags.length && !tags.length) untagged++;
    const removed = row.tags.filter((tag) => !tags.includes(tag));
    if (removed.length) changed.push({ id: row.id, tags, keywords: [...new Set([...row.keywords, ...removed])] });
  });
  return { before: raw.size, after: [...counts.values()].filter((n) => n >= min).length, untagged, changed };
}
