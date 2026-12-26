/**
 * Reads mymind exports and bookymarky backups.
 *
 * @module
 */

import { normalizeTags } from "./tags";
import { hostOf, normalizeUrl } from "./url";

/** A bookmark ready to be stored. */
export interface ImportItem {
  url: string;
  title: string;
  description: string;
  note: string;
  image: string;
  tags: string[];
  keywords: string[];
  /** Empty when it is in the library. */
  archived_at: string;
  created_at: string;
}
/** Bookmarks to import, and the titles of the entries without a usable link. */
export interface ParsedImport {
  items: ImportItem[];
  skipped: string[];
}

/**
 * Parses RFC 4180 CSV: quotes, commas and line breaks inside fields.
 *
 * @param text - File contents. A byte order mark is ignored.
 * @returns Rows of fields, without the empty rows.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (src[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f !== ""));
}

/** Trims and shortens a string; anything else becomes an empty string. */
const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Turns an untrusted date into ISO 8601, or into the fallback if it is not valid. */
function isoDate(value: unknown, fallback: string): string {
  const date = new Date(typeof value === "string" ? value : Number.NaN);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

/**
 * Validates and normalizes an untrusted bookmark.
 *
 * @param raw - Object from a request or a file.
 * @returns The clean bookmark, or `null` if its link is not valid.
 */
export function toItem(raw: Record<string, unknown>): ImportItem | null {
  const url = normalizeUrl(raw.url);
  if (!url) return null;
  return {
    url,
    title: str(raw.title, 300) || hostOf(url),
    description: str(raw.description, 600),
    note: str(raw.note, 5000),
    image: str(raw.image, 4000).startsWith("https://") ? str(raw.image, 4000) : "",
    tags: normalizeTags(raw.tags),
    keywords: normalizeTags(raw.keywords, 100),
    archived_at: isoDate(raw.archived_at, ""),
    created_at: isoDate(raw.created_at, new Date().toISOString()),
  };
}

/**
 * Accepts mymind's cards.csv or this app's own JSON backup.
 *
 * @param text - File contents.
 * @returns The bookmarks found and the entries skipped.
 * @throws {SyntaxError} If the JSON is damaged.
 * @throws {Error} If the file is neither format. The message is meant for the person.
 */
export function parseImport(text: string): ParsedImport {
  let raws: Record<string, unknown>[];
  if (/^\s*\{/.test(text)) {
    const data = JSON.parse(text) as { bookmarks?: unknown };
    if (!Array.isArray(data.bookmarks)) throw new Error("This JSON is not a bookymarky backup");
    raws = data.bookmarks.filter((b) => b && typeof b === "object");
  } else {
    const [header, ...rows] = parseCsv(text);
    const cols = (header ?? []).map((name) => name.trim().toLowerCase());
    if (!cols.includes("url")) throw new Error("This CSV has no url column");
    raws = rows.map((row) => {
      const get = (name: string) => row[cols.indexOf(name)] ?? "";
      return {
        url: get("url"),
        title: get("title"),
        description: get("content"),
        note: get("note"),
        tags: get("tags").split(","),
        created_at: get("created"),
      };
    });
  }
  const items: ImportItem[] = [];
  const skipped: string[] = [];
  for (const raw of raws) {
    const item = toItem(raw);
    if (item) items.push(item);
    else skipped.push(str(raw.title, 100) || "(untitled)");
  }
  return { items, skipped };
}
