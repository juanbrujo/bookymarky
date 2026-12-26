/**
 * HTTP API of bookymarky. Everything lives under `/api`; the rest is static assets.
 *
 * @module
 */

import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { endSession, loginMethod, requireHttps, requireSession, safeEqual, sameOrigin, startSession } from "./auth";
import { type CoverRow, downloadImage, enrich } from "./covers";
import { googleCallback, googleRedirect } from "./google";
import { type ParsedImport, parseImport, toItem } from "./import";
import { fetchMeta } from "./meta";
import { limitNew, normalizeTag, suggestFromLibrary, suggestWithAi, type TagCount } from "./tags";
import { canonicalizer, type TaggedRow, tidy } from "./tidy";
import { hostOf, normalizeUrl } from "./url";

/** A bookmark as stored in D1. `tags` and `keywords` are JSON arrays. */
interface Row extends CoverRow {
  note: string;
  tags: string;
  keywords: string;
  archived_at: string;
  created_at: string;
  updated_at: string;
}

const PAGE_SIZE = 60;
const SORTS: Record<string, string> = {
  recent: "b.created_at DESC, b.id DESC",
  oldest: "b.created_at, b.id",
  title: "b.title COLLATE NOCASE, b.id",
};
const WRITE_CHUNK = 200;
/** Converts a database row to its API shape. */
const toBookmark = (row: Row) => ({
  ...row,
  tags: JSON.parse(row.tags) as string[],
  keywords: JSON.parse(row.keywords) as string[],
});

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.use(async (c, next) => {
  await next();
  if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
});
app.use(requireHttps);
app.use(sameOrigin);

const tooLarge = (c: { json: (body: object, status: 413) => Response }) => c.json({ error: "Content too large" }, 413);
const smallBody = bodyLimit({ maxSize: 64 * 1024, onError: tooLarge });
const importBody = bodyLimit({ maxSize: 5 * 1024 * 1024, onError: tooLarge });
app.use((c, next) => (c.req.path === "/api/import" ? importBody(c, next) : smallBody(c, next)));

app.onError((error, c) => {
  if (error instanceof SyntaxError) return c.json({ error: "Invalid data" }, 400);
  console.error(
    JSON.stringify({ message: "request failed", method: c.req.method, path: c.req.path, error: error.message }),
  );
  return c.json({ error: "Something went wrong. Try again." }, 500);
});
app.notFound((c) => c.json({ error: "Not found" }, 404));

/**
 * Reads a JSON object from the request.
 *
 * @param req - Hono request.
 * @returns The object, or an empty one if the body is other JSON.
 * @throws {SyntaxError} If the body is not JSON. `onError` turns it into a 400.
 */
async function readObject(req: { json: () => Promise<unknown> }): Promise<Record<string, unknown>> {
  const body = await req.json();
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

// --- Session ---

/** Counts a sign-in attempt for this IP and tells whether it is still allowed. */
const underLimit = async (c: { env: Env; req: { header: (name: string) => string | undefined } }) =>
  (await c.env.LOGIN_LIMITER.limit({ key: c.req.header("cf-connecting-ip") ?? "local" })).success;

app.get("/auth", (c) => {
  const method = loginMethod(c.env);
  return method ? c.json({ method }) : c.json({ error: "Sign-in is not set up yet. The README has the steps." }, 503);
});

app.get("/auth/google", async (c) => {
  if (loginMethod(c.env) !== "google") return c.json({ error: "Not found" }, 404);
  return (await underLimit(c)) ? googleRedirect(c) : c.redirect("/?login=failed");
});

app.get("/auth/google/callback", async (c) => {
  if (loginMethod(c.env) !== "google") return c.json({ error: "Not found" }, 404);
  const result = await googleCallback(c);
  if (result.ok) {
    await startSession(c);
    return c.redirect(result.back);
  }
  return c.redirect(`${result.back}${result.back.includes("?") ? "&" : "?"}login=${result.reason}`);
});

app.post("/login", async (c) => {
  if (loginMethod(c.env) !== "password") return c.json({ error: "Password sign-in is off" }, 403);
  if (!(await underLimit(c))) return c.json({ error: "Too many attempts. Wait a minute." }, 429);
  const { password } = await readObject(c.req);
  if (typeof password !== "string" || !(await safeEqual(password, c.env.APP_PASSWORD))) {
    return c.json({ error: "Wrong password" }, 401);
  }
  await startSession(c);
  return c.json({ ok: true });
});

app.post("/logout", (c) => {
  endSession(c);
  c.header("clear-site-data", '"cache"');
  return c.json({ ok: true });
});

// Everything below requires a session.
app.use(requireSession);

app.get("/session", (c) => c.json({ ok: true }));

// --- Reading ---

/**
 * Turns each word into a quoted prefix, so FTS5 syntax is never exposed.
 *
 * @param q - Search typed by the person.
 * @returns An FTS5 query where every word must match, or an empty string.
 */
const ftsQuery = (q: string) =>
  (q.normalize("NFKC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .slice(0, 12)
    .map((w) => `"${w}"*`)
    .join(" ");

app.get("/bookmarks", async (c) => {
  const q = (c.req.query("q") ?? "").slice(0, 200);
  const tags = (c.req.queries("tag") ?? []).map(normalizeTag).filter(Boolean).slice(0, 10);
  const offset = Math.min(Math.max(Math.trunc(Number(c.req.query("offset"))) || 0, 0), 1_000_000);
  const match = ftsQuery(q);
  if (q.trim() && !match) return c.json({ bookmarks: [], total: 0 });

  const where = tags.map(() => "EXISTS (SELECT 1 FROM json_each(b.tags) WHERE value = ?)");
  where.push(c.req.query("archived") ? "b.archived_at <> ''" : "b.archived_at = ''");
  const params: string[] = [...tags];
  if (match) {
    where.unshift("bookmarks_fts MATCH ?");
    params.unshift(match);
  }
  const from = `FROM bookmarks b ${match ? "JOIN bookmarks_fts ON bookmarks_fts.rowid = b.id" : ""}
    WHERE ${where.join(" AND ")}`;
  const sort = c.req.query("sort") ?? "";
  const order = Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.recent;

  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT b.* ${from} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ?`).bind(...params, offset),
    c.env.DB.prepare(`SELECT count(*) AS n ${from}`).bind(...params),
  ]);
  return c.json({
    bookmarks: (rows!.results as Row[]).map(toBookmark),
    total: (total!.results[0] as { n: number }).n,
  });
});

type Shelf = "all" | "library" | "archive";
const SHELVES: Record<Shelf, string> = {
  all: "",
  library: "WHERE archived_at = ''",
  archive: "WHERE archived_at <> ''",
};

/**
 * Lists the visible tags with their number of bookmarks, most used first.
 *
 * @param db - D1 binding.
 * @param shelf - Which bookmarks to count.
 * @returns The tags in use there.
 */
async function tagCounts(db: D1Database, shelf: Shelf): Promise<TagCount[]> {
  const { results } = await db
    .prepare(
      `SELECT value AS name, count(*) AS count FROM bookmarks, json_each(bookmarks.tags) ${SHELVES[shelf]}
       GROUP BY value ORDER BY count DESC, name`,
    )
    .all<TagCount>();
  return results;
}

app.get("/tags", async (c) =>
  c.json({ tags: await tagCounts(c.env.DB, c.req.query("archived") ? "archive" : "library") }),
);

// --- Tidy tags ---

/** Cleans the minimum number of uses: 3 by default, between 2 and 50. */
const minUses = (value: unknown) => Math.min(Math.max(Math.trunc(Number(value)) || 3, 2), 50);

/** Loads the tags of every bookmark. */
async function taggedRows(db: D1Database): Promise<TaggedRow[]> {
  const { results } = await db
    .prepare("SELECT id, tags, keywords FROM bookmarks")
    .all<{ id: number; tags: string; keywords: string }>();
  return results.map((r) => ({ id: r.id, tags: JSON.parse(r.tags), keywords: JSON.parse(r.keywords) }));
}

app.get("/tags/tidy", async (c) => {
  const rows = await taggedRows(c.env.DB);
  const { before, after, untagged } = tidy(rows, minUses(c.req.query("min")));
  return c.json({ before, after, untagged, hidden: new Set(rows.flatMap((r) => r.keywords)).size });
});

app.post("/tags/tidy", async (c) => {
  const { min } = await readObject(c.req);
  const { before, after, untagged, changed } = tidy(await taggedRows(c.env.DB), minUses(min));
  const update = c.env.DB.prepare(
    `UPDATE bookmarks SET tags = j.value -> 'tags', keywords = j.value -> 'keywords'
     FROM json_each(?1) AS j WHERE bookmarks.id = j.value ->> 'id'`,
  );
  const writes = [];
  for (let i = 0; i < changed.length; i += WRITE_CHUNK)
    writes.push(update.bind(JSON.stringify(changed.slice(i, i + WRITE_CHUNK))));
  // batch is a transaction: it tidies everything or nothing.
  if (writes.length) await c.env.DB.batch(writes);
  return c.json({ before, after, untagged });
});

app.delete("/tags/tidy", async (c) => {
  await c.env.DB.prepare(
    `UPDATE bookmarks SET keywords = '[]', tags = (
       SELECT json_group_array(value) FROM (SELECT value FROM json_each(bookmarks.tags) UNION SELECT value FROM json_each(bookmarks.keywords)))
     WHERE keywords <> '[]'`,
  ).run();
  return c.json({ ok: true });
});

app.get("/export", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM bookmarks ORDER BY created_at DESC, id DESC").all<Row>();
  c.header("content-disposition", `attachment; filename="bookymarky-${new Date().toISOString().slice(0, 10)}.json"`);
  return c.json({ app: "bookymarky", version: 1, bookmarks: results.map(toBookmark) });
});

// --- Writing ---

/** Finds a bookmark by its normalized URL. */
const findByUrl = (db: D1Database, url: string) =>
  db.prepare("SELECT * FROM bookmarks WHERE url = ?").bind(url).first<Row>();

app.post("/suggest", async (c) => {
  const body = await readObject(c.req);
  const url = normalizeUrl(body.url);
  if (!url) return c.json({ error: "Enter a valid http or https link" }, 400);
  const existing = await findByUrl(c.env.DB, url);
  if (existing) return c.json({ url, existing: toBookmark(existing), tags: [], source: "none" });

  const host = hostOf(url);
  const [meta, library, site] = await Promise.all([
    fetchMeta(url),
    tagCounts(c.env.DB, "all"),
    c.env.DB.prepare(
      "SELECT tags FROM bookmarks WHERE instr(url, ?1) > 0 OR instr(url, ?2) > 0 ORDER BY created_at DESC LIMIT 50",
    )
      .bind(`://${host}/`, `://www.${host}/`)
      .all<{ tags: string }>(),
  ]);
  const page = {
    url,
    title: (typeof body.title === "string" && body.title.slice(0, 300)) || meta.title,
    description: meta.description,
    text: typeof body.text === "string" ? body.text.slice(0, 2000) : "",
  };

  let tags: string[] = [];
  let source = "ai";
  try {
    tags = limitNew(await suggestWithAi(c.env.AI, page, library), library, canonicalizer(library), url);
  } catch (error) {
    console.warn(
      JSON.stringify({ message: "ai unavailable", error: error instanceof Error ? error.message : String(error) }),
    );
  }
  if (!tags.length) {
    source = "library";
    tags = suggestFromLibrary(
      page,
      library,
      site.results.map((r) => JSON.parse(r.tags) as string[]),
    );
  }
  // The image the person sees in their browser helps when the site blocks the server.
  const images = [...new Set([...meta.images, normalizeUrl(body.image) ?? ""])].filter(Boolean).slice(0, 5);
  return c.json({
    url,
    existing: null,
    meta: { title: meta.title, description: meta.description, images },
    tags,
    source,
  });
});

app.post("/bookmarks", async (c) => {
  const body = await readObject(c.req);
  const item = toItem({ ...body, created_at: undefined });
  if (!item) return c.json({ error: "Enter a valid http or https link" }, 400);
  const row = await c.env.DB.prepare(
    `INSERT INTO bookmarks (url, title, description, note, image, tags, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) ON CONFLICT (url) DO NOTHING RETURNING *`,
  )
    .bind(item.url, item.title, item.description, item.note, item.image, JSON.stringify(item.tags), item.created_at)
    .first<Row>();
  if (!row) {
    const existing = await findByUrl(c.env.DB, item.url);
    return c.json({ error: "You already saved this", existing: existing && toBookmark(existing) }, 409);
  }
  c.executionCtx.waitUntil(enrich(c.env, row));
  return c.json({ bookmark: toBookmark(row) }, 201);
});

app.put("/bookmarks/:id{[0-9]+}", async (c) => {
  const body = await readObject(c.req);
  const current = await c.env.DB.prepare("SELECT * FROM bookmarks WHERE id = ?")
    .bind(Number(c.req.param("id")))
    .first<Row>();
  if (!current) return c.json({ error: "Not found" }, 404);
  const item = toItem({ ...toBookmark(current), ...body, url: current.url });
  if (!item) return c.json({ error: "Invalid data" }, 400);
  const row = await c.env.DB.prepare(
    "UPDATE bookmarks SET title = ?2, note = ?3, tags = ?4, updated_at = ?5 WHERE id = ?1 RETURNING *",
  )
    .bind(current.id, item.title, item.note, JSON.stringify(item.tags), new Date().toISOString())
    .first<Row>();
  return row ? c.json({ bookmark: toBookmark(row) }) : c.json({ error: "Not found" }, 404);
});

app.delete("/bookmarks/:id{[0-9]+}", async (c) => {
  const row = await c.env.DB.prepare("DELETE FROM bookmarks WHERE id = ? RETURNING cover")
    .bind(Number(c.req.param("id")))
    .first<{ cover: string }>();
  if (row?.cover) c.executionCtx.waitUntil(c.env.COVERS.delete(row.cover));
  return row ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

/** Moves a bookmark to the archive, or back to the library with an empty date. */
async function setArchived(c: Context<{ Bindings: Env }>, archivedAt: string) {
  const row = await c.env.DB.prepare("UPDATE bookmarks SET archived_at = ?2 WHERE id = ?1 RETURNING *")
    .bind(Number(c.req.param("id")), archivedAt)
    .first<Row>();
  return row ? c.json({ bookmark: toBookmark(row) }) : c.json({ error: "Not found" }, 404);
}

app.put("/bookmarks/:id{[0-9]+}/archive", (c) => setArchived(c, new Date().toISOString()));
app.delete("/bookmarks/:id{[0-9]+}/archive", (c) => setArchived(c, ""));

// --- Covers ---

app.post("/bookmarks/:id{[0-9]+}/refresh", async (c) => {
  const row = await c.env.DB.prepare("SELECT * FROM bookmarks WHERE id = ?")
    .bind(Number(c.req.param("id")))
    .first<Row>();
  const updated = row && (await enrich(c.env, row));
  return updated ? c.json({ bookmark: toBookmark(updated) }) : c.json({ error: "Not found" }, 404);
});

app.get("/covers/pending", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id FROM bookmarks WHERE cover = '' AND checked_at = '' ORDER BY created_at DESC LIMIT 1000",
  ).all<{ id: number }>();
  return c.json({ ids: results.map((r) => r.id) });
});

app.post("/covers/retry", async (c) => {
  const { results } = await c.env.DB.prepare(
    "UPDATE bookmarks SET checked_at = '' WHERE cover = '' RETURNING id",
  ).all();
  return c.json({ count: results.length });
});

app.get("/covers/:name{[0-9a-f-]{36}}", async (c) => {
  const object = await c.env.COVERS.get(c.req.param("name"));
  if (!object) return c.json({ error: "Not found" }, 404);
  return new Response(object.body, {
    headers: {
      "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
      // The name is unique per download, so the browser's copy never goes stale.
      "cache-control": "private, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
});

/** Preview while saving: the browser never asks the external site for the image. */
app.get("/preview", async (c) => {
  const image = await downloadImage(c.req.query("url") ?? "");
  if (!image) return c.json({ error: "No image" }, 404);
  return new Response(image.bytes, {
    headers: { "content-type": image.type, "content-security-policy": "default-src 'none'; sandbox" },
  });
});

app.post("/import", async (c) => {
  const text = await c.req.text();
  let parsed: ParsedImport;
  try {
    parsed = parseImport(text);
  } catch (error) {
    return c.json({ error: error instanceof SyntaxError ? "The JSON file is damaged" : (error as Error).message }, 400);
  }
  let imported = 0;
  // One query per chunk: the free plan limits queries per request.
  for (let i = 0; i < parsed.items.length; i += WRITE_CHUNK) {
    const { results } = await c.env.DB.prepare(
      `INSERT INTO bookmarks (url, title, description, note, image, tags, keywords, archived_at, created_at, updated_at)
       SELECT value ->> 'url', value ->> 'title', value ->> 'description', value ->> 'note', value ->> 'image',
              value -> 'tags', value -> 'keywords', value ->> 'archived_at', value ->> 'created_at', value ->> 'created_at'
       FROM json_each(?1) WHERE true ON CONFLICT (url) DO NOTHING RETURNING id`,
    )
      .bind(JSON.stringify(parsed.items.slice(i, i + WRITE_CHUNK)))
      .all();
    imported += results.length;
  }
  return c.json({ imported, duplicates: parsed.items.length - imported, skipped: parsed.skipped });
});

export default app;
