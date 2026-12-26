import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";

const ORIGIN = "https://bm.test";
const PNG = new Uint8Array(64);
PNG.set([0x89, 0x50, 0x4e, 0x47]);
PNG.set([0, 0, 4, 0xb0, 0, 0, 2, 0x76], 16);
const storedCovers = async () => (await env.COVERS.list()).objects.map(({ key: name }) => name);
// biome-ignore lint/suspicious/noExplicitAny: tests check the shape of each answer themselves.
type Json = any;
let cookie = "";
/** Variables that a test adds or changes. */
let extra: Record<string, string> = {};
let screenshot: () => Response;
let aiRun: (...args: unknown[]) => Promise<unknown>;

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const ctx = createExecutionContext();
  const res = await app.fetch(
    new Request(`${ORIGIN}/api${path}`, {
      method,
      headers: { origin: ORIGIN, cookie, ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    {
      ...env,
      ...extra,
      BROWSER: { quickAction: async () => screenshot() },
      AI: { run: (...a: unknown[]) => aiRun(...a) },
    } as unknown as Env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}
const data = async (res: Response | Promise<Response>) => (await res).json() as Promise<Json>;
const login = (password: string, ip = "1.1.1.1") => call("POST", "/login", { password }, { "cf-connecting-ip": ip });

beforeEach(async () => {
  extra = {};
  await env.DB.exec("DELETE FROM bookmarks");
  for (const name of await storedCovers()) await env.COVERS.delete(name);
  screenshot = () => new Response("", { status: 500 });
  aiRun = async () => {
    throw new Error("no AI");
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: URL) =>
    String(input).endsWith(".png")
      ? new Response(PNG)
      : new Response(
          '<head><title>From the web</title><meta name="description" content="Description"><meta property="og:image" content="https://a.com/i.png"></head>',
          { headers: { "content-type": "text/html" } },
        ),
  );
  cookie = "";
  const res = await login("test-password-123", crypto.randomUUID());
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("access", () => {
  it("uses a hardened cookie", async () => {
    const header = (await login("test-password-123")).headers.get("set-cookie")!;
    for (const part of ["__Host-", "HttpOnly", "Secure", "SameSite=Lax"]) expect(header).toContain(part);
  });
  it("requires a session on every data route", async () => {
    const good = cookie;
    const routes: [string, string][] = [
      ["GET", "/session"],
      ["GET", "/bookmarks"],
      ["GET", "/tags"],
      ["GET", "/tags/tidy"],
      ["POST", "/tags/tidy"],
      ["DELETE", "/tags/tidy"],
      ["GET", "/export"],
      ["GET", "/covers/pending"],
      ["POST", "/covers/retry"],
      ["GET", "/covers/00000000-0000-0000-0000-000000000000"],
      ["GET", "/preview?url=https://a.com/i.png"],
      ["POST", "/suggest"],
      ["POST", "/bookmarks"],
      ["PUT", "/bookmarks/1"],
      ["DELETE", "/bookmarks/1"],
      ["PUT", "/bookmarks/1/archive"],
      ["DELETE", "/bookmarks/1/archive"],
      ["POST", "/bookmarks/1/refresh"],
      ["POST", "/import"],
    ];
    const far = Date.now() + 1e9;
    for (const bad of ["", `__Host-bm_session=${far}.${"0".repeat(64)}`, good.replace(/=\d+/, `=${far * 2}`)]) {
      cookie = bad;
      for (const [method, path] of routes)
        expect((await call(method, path, method === "GET" ? undefined : {})).status, `${method} ${path}`).toBe(401);
    }
  });
  it("rejects other origins", async () => {
    expect((await call("POST", "/bookmarks", { url: "https://a.com" }, { origin: "https://evil.test" })).status).toBe(
      403,
    );
    expect((await call("POST", "/login", { password: "x" }, { origin: "" })).status).toBe(403);
  });
  it("moves plain HTTP to HTTPS, except on this computer", async () => {
    const at = (origin: string) => app.fetch(new Request(`${origin}/api/auth?x=1`), env, createExecutionContext());
    const res = await at("http://bm.test");
    expect([res.status, res.headers.get("location")]).toEqual([308, "https://bm.test/api/auth?x=1"]);
    expect((await at("http://localhost:8787")).status).toBe(200);
  });
  it("limits password attempts", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await login("wrong", "9.9.9.9")).status);
    expect(codes[0]).toBe(401);
    expect(codes.at(-1)).toBe(429);
  });
});

describe("sign in with Google", () => {
  const google = {
    GOOGLE_CLIENT_ID: "client",
    GOOGLE_CLIENT_SECRET: "test-value",
    ALLOWED_EMAILS: "Me@Example.com, other@example.com",
  };
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  /** Starts the flow and returns what the browser would have when it comes back. */
  async function begin(back = "/") {
    cookie = "";
    const res = await call("GET", `/auth/google?back=${encodeURIComponent(back)}`, undefined, {
      "cf-connecting-ip": crypto.randomUUID(),
    });
    const url = new URL(res.headers.get("location")!);
    cookie = res.headers.get("set-cookie")!.split(";")[0]!;
    return {
      header: res.headers.get("set-cookie")!,
      url,
      state: url.searchParams.get("state")!,
      nonce: url.searchParams.get("nonce")!,
    };
  }
  function respond(claims: Record<string, unknown>) {
    const mock = vi.fn(async (_url: string, _init: { body: URLSearchParams }) =>
      Response.json({ id_token: `x.${encode(claims)}.x` }),
    );
    vi.stubGlobal("fetch", mock);
    return mock;
  }
  const claims = (nonce: string) => ({
    iss: "https://accounts.google.com",
    aud: "client",
    exp: Date.now() / 1000 + 60,
    nonce,
    email: "me@example.com",
    email_verified: true,
  });
  const finish = async (state: string) => {
    const res = await call("GET", `/auth/google/callback?code=abc&state=${state}`);
    const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-bm_session="));
    return { location: res.headers.get("location"), session: session?.split(";")[0] };
  };

  it("lets an allowed account in, uses PKCE and returns to the original screen", async () => {
    extra = google;
    const { header, url, state, nonce } = await begin("/save?x=1");
    for (const part of ["__Host-", "HttpOnly", "Secure", "SameSite=Lax"]) expect(header).toContain(part);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe("https://bm.test/api/auth/google/callback");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const mock = respond(claims(nonce));
    const { location, session } = await finish(state);
    expect(location).toBe("/save?x=1");
    expect(mock.mock.calls[0]![1].body.get("code_verifier")).toHaveLength(43);
    cookie = session!;
    expect((await call("GET", "/session")).status).toBe(200);
    // Removing an email ends its open sessions.
    extra = { ...google, ALLOWED_EMAILS: "other@example.com" };
    expect((await call("GET", "/session")).status).toBe(401);
  });
  it("rejects unknown accounts, unverified emails and mismatched tokens", async () => {
    extra = google;
    for (const [change, reason] of [
      [{ email: "stranger@example.com" }, "denied"],
      [{ email_verified: false }, "denied"],
      [{ email: undefined }, "denied"],
      [{ aud: "other" }, "failed"],
      [{ iss: "https://evil.test" }, "failed"],
      [{ exp: 1 }, "failed"],
      [{ nonce: "other" }, "failed"],
    ] as const) {
      const { state, nonce } = await begin();
      respond({ ...claims(nonce), ...change });
      expect(await finish(state), JSON.stringify(change)).toEqual({
        location: `/?login=${reason}`,
        session: undefined,
      });
    }
  });
  it("requires the browser that started (state) and does not call Google otherwise", async () => {
    extra = google;
    const { state, nonce } = await begin();
    const mock = respond(claims(nonce));
    expect((await finish("other")).session).toBeUndefined();
    cookie = "";
    expect((await finish(state)).session).toBeUndefined();
    expect(mock).not.toHaveBeenCalled();
  });
  it("never redirects outside the app", async () => {
    extra = google;
    for (const back of ["https://evil.test", "//evil.test", "/\\evil.test", "/api/export", "/save/../x"]) {
      const { state } = await begin(back);
      expect((await finish(state)).location, back).toBe("/?login=failed");
    }
  });
  it("turns the password off with Google, and has no Google route without it", async () => {
    expect(await data(call("GET", "/auth"))).toEqual({ method: "password" });
    expect((await call("GET", "/auth/google")).status).toBe(404);
    extra = google;
    expect(await data(call("GET", "/auth"))).toEqual({ method: "google" });
    expect((await login("test-password-123")).status).toBe(403);
    expect((await call("GET", "/session")).status).toBe(401);
    extra = { ...google, ALLOWED_EMAILS: " , " };
    expect(await data(call("GET", "/auth"))).toEqual({ method: "password" });
  });
});

describe("bookmarks", () => {
  it("saves, completes, edits and deletes", async () => {
    const created = await call("POST", "/bookmarks", {
      url: "https://a.com/?utm_source=x",
      title: "Mine",
      tags: ["Open Source"],
    });
    expect(created.status).toBe(201);
    const { id } = (await data(created)).bookmark;
    let [item] = (await data(call("GET", "/bookmarks"))).bookmarks;
    expect(item).toMatchObject({
      url: "https://a.com/",
      title: "Mine",
      description: "Description",
      image: "https://a.com/i.png",
      tags: ["open-source"],
    });

    expect((await call("POST", "/bookmarks", { url: "https://a.com/" })).status).toBe(409);
    item = (
      await data(call("PUT", `/bookmarks/${id}`, { note: "My reminder", tags: ["css"], url: "https://other.com" }))
    ).bookmark;
    expect(item).toMatchObject({ url: "https://a.com/", title: "Mine", note: "My reminder", tags: ["css"] });

    expect((await data(call("GET", "/bookmarks?q=reminder"))).total).toBe(1);
    expect((await call("DELETE", `/bookmarks/${id}`)).status).toBe(200);
    expect((await data(call("GET", "/bookmarks?q=reminder"))).total).toBe(0);
  });
  it("rejects dangerous URLs and invalid JSON", async () => {
    expect((await call("POST", "/bookmarks", { url: "javascript:alert(1)" })).status).toBe(400);
    expect((await call("POST", "/bookmarks", "{bad")).status).toBe(400);
    expect((await call("POST", "/bookmarks", { url: "https://a.com", note: "x".repeat(70_000) })).status).toBe(413);
  });
  it("searches without accents, by prefix and by tag, and resists FTS syntax", async () => {
    await call("POST", "/bookmarks", { url: "https://a.com/1", title: "Café typography", tags: ["web design", "css"] });
    await call("POST", "/bookmarks", { url: "https://b.com/2", title: "Recipes", tags: ["css"] });
    const total = async (query: string) => (await data(call("GET", `/bookmarks?${query}`))).total;
    expect(await total("q=cafe typo")).toBe(1);
    expect(await total("q=web-design")).toBe(1);
    expect(await total("tag=css")).toBe(2);
    expect(await total("tag=css&tag=web-design")).toBe(1);
    expect(await total("q=recipes&tag=web-design")).toBe(0);
    expect(await total("tag=cs")).toBe(0);
    for (const q of ['"', "*", "a OR", "title:", "NEAR(", "' OR 1=1 --", "((("]) {
      expect((await call("GET", `/bookmarks?q=${encodeURIComponent(q)}`)).status, q).toBe(200);
    }
    expect((await data(call("GET", "/tags"))).tags).toEqual([
      { name: "css", count: 2 },
      { name: "web-design", count: 1 },
    ]);
  });
});

describe("archive", () => {
  const total = async (path: string) => (await data(call("GET", path))).total;
  it("leaves the library but stays searchable in the archive, in backups and when saved again", async () => {
    const { id } = (await data(call("POST", "/bookmarks", { url: "https://a.com/1", title: "Old", tags: ["css"] })))
      .bookmark;
    await call("POST", "/bookmarks", { url: "https://a.com/2", title: "Current", tags: ["font"] });
    expect((await data(call("PUT", `/bookmarks/${id}/archive`))).bookmark.archived_at).toMatch(/^\d{4}-/);
    expect([await total("/bookmarks"), await total("/bookmarks?archived=1")]).toEqual([1, 1]);
    expect([await total("/bookmarks?q=old"), await total("/bookmarks?q=old&archived=1")]).toEqual([0, 1]);
    expect((await data(call("GET", "/tags"))).tags).toEqual([{ name: "font", count: 1 }]);
    expect((await data(call("GET", "/tags?archived=1"))).tags).toEqual([{ name: "css", count: 1 }]);
    expect((await data(call("POST", "/suggest", { url: "https://a.com/1" }))).existing.archived_at).not.toBe("");

    const backup = await (await call("GET", "/export")).text();
    await env.DB.exec("DELETE FROM bookmarks");
    await call("POST", "/import", backup);
    const [item] = (await data(call("GET", "/bookmarks?archived=1"))).bookmarks;
    expect(item.title).toBe("Old");
    expect((await data(call("DELETE", `/bookmarks/${item.id}/archive`))).bookmark.archived_at).toBe("");
    expect(await total("/bookmarks")).toBe(2);
    expect((await call("PUT", "/bookmarks/999999/archive")).status).toBe(404);
  });
});

describe("sorting", () => {
  it("shows the newest first, also when searching", async () => {
    const row = (title: string, day: string) => `1,WebPage,${title},https://${day}.com/,,,css,2026-01-${day}T00:00:00Z`;
    await call(
      "POST",
      "/import",
      `id,type,title,url,content,note,tags,created\n${[row("beta css", "02"), row("alpha css css", "03"), row("Zeta css", "01")].join("\n")}`,
    );
    const titles = async (query: string) =>
      (await data(call("GET", `/bookmarks?${query}`))).bookmarks.map((b: { title: string }) => b.title[0]).join("");
    expect(await titles("")).toBe("abZ");
    expect(await titles("q=css")).toBe("abZ");
    expect(await titles("sort=oldest")).toBe("Zba");
    expect(await titles("sort=title&q=css")).toBe("abZ");
    expect(await titles("sort=constructor")).toBe("abZ");
  });
});

describe("covers", () => {
  it("stores its own copy, serves it with a session and deletes it with the bookmark", async () => {
    const { id } = (await data(call("POST", "/bookmarks", { url: "https://a.com/1" }))).bookmark;
    const [item] = (await data(call("GET", "/bookmarks"))).bookmarks;
    expect(item).toMatchObject({ cover_w: 1200, cover_h: 630, title: "From the web" });
    const res = await call("GET", `/covers/${item.cover}`);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("private");
    expect((await res.arrayBuffer()).byteLength).toBe(64);
    // Looking it up again does not duplicate files.
    await call("POST", `/bookmarks/${id}/refresh`);
    expect(await storedCovers()).toEqual([item.cover]);
    await call("DELETE", `/bookmarks/${id}`);
    expect(await storedCovers()).toEqual([]);
  });
  it("leaves a single file after simultaneous lookups", async () => {
    await call("POST", "/import", "url,title\nhttps://a.com/2,Two");
    const { ids } = await data(call("GET", "/covers/pending"));
    await Promise.all([1, 2, 3].map(() => call("POST", `/bookmarks/${ids[0]}/refresh`)));
    expect(await storedCovers()).toHaveLength(1);
    await call("DELETE", `/bookmarks/${ids[0]}`);
  });
  it("takes a screenshot when the page has no image, and retries when the limit is busy", async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response("<title>No image</title>", { headers: { "content-type": "text/html" } }),
    );
    screenshot = () => new Response("", { status: 429 });
    const { id } = (await data(call("POST", "/bookmarks", { url: "https://a.com/4" }))).bookmark;
    expect((await data(call("GET", "/covers/pending"))).ids).toEqual([id]);
    screenshot = () => new Response(PNG);
    expect((await data(call("POST", `/bookmarks/${id}/refresh`))).bookmark).toMatchObject({ cover_w: 1200, image: "" });
    expect((await data(call("GET", "/covers/pending"))).ids).toEqual([]);
  });
  it("does not take screenshots of pages that answer with an error", async () => {
    vi.stubGlobal("fetch", async () => new Response("blocked", { status: 403 }));
    screenshot = () => {
      throw new Error("must not be called");
    };
    await call("POST", "/bookmarks", { url: "https://a.com/5" });
    expect(await storedCovers()).toEqual([]);
  });
  it("does not insist on the ones without a cover unless asked", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    await call("POST", "/bookmarks", { url: "https://a.com/3", title: "Three" });
    expect((await data(call("GET", "/covers/pending"))).ids).toEqual([]);
    expect((await data(call("POST", "/covers/retry"))).count).toBe(1);
    expect((await data(call("GET", "/covers/pending"))).ids).toHaveLength(1);
  });
});

describe("suggestions", () => {
  it("uses AI and normalizes its output", async () => {
    aiRun = async () => ({ response: { tags: ["Web Design", "web-design", "CSS"] } });
    expect(await data(call("POST", "/suggest", { url: "https://a.com" }))).toMatchObject({
      source: "ai",
      tags: ["web-design", "css"],
      meta: { title: "From the web" },
    });
  });
  it("adds the image sent by the bookmarklet, if valid", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    const images = async (image: string) =>
      (await data(call("POST", "/suggest", { url: "https://x.com/a", image }))).meta.images;
    expect(await images("https://pbs.test/photo.jpg")).toEqual(["https://pbs.test/photo.jpg"]);
    expect(await images("javascript:alert(1)")).toEqual([]);
  });
  it("suggests from the library without AI, and detects duplicates", async () => {
    await call("POST", "/bookmarks", { url: "https://a.com/1", title: "x", tags: ["css"] });
    expect(await data(call("POST", "/suggest", { url: "https://b.com/", title: "CSS tricks" }))).toMatchObject({
      source: "library",
      tags: ["css"],
      existing: null,
    });
    expect((await data(call("POST", "/suggest", { url: "https://a.com/1" }))).existing.tags).toEqual(["css"]);
  });
});

describe("tidy tags", () => {
  const seed = () =>
    call(
      "POST",
      "/import",
      `url,title,tags\n${["font,css,single", "fonts,css", "font,css,mesh-gradient", "solo"].map((t, i) => `https://a.com/${i},T${i},"${t}"`).join("\n")}`,
    );
  const names = async () => (await data(call("GET", "/tags"))).tags.map((t: { name: string }) => t.name).sort();
  it("previews the result, merges variants, keeps searches working and can be undone", async () => {
    await seed();
    const all = await names();
    expect(await data(call("GET", "/tags/tidy?min=3"))).toEqual({ before: 6, after: 2, untagged: 1, hidden: 0 });
    expect(await names()).toEqual(all);
    expect((await call("POST", "/tags/tidy", { min: 3 })).status).toBe(200);
    expect(await names()).toEqual(["css", "font"]);
    expect((await data(call("GET", "/tags"))).tags).toContainEqual({ name: "font", count: 3 });
    expect((await data(call("GET", "/bookmarks?q=mesh"))).total).toBe(1);

    const backup = await (await call("GET", "/export")).text();
    await env.DB.exec("DELETE FROM bookmarks");
    await call("POST", "/import", backup);
    expect((await data(call("GET", "/tags/tidy"))).hidden).toBe(4);

    await call("DELETE", "/tags/tidy");
    expect(await names()).toEqual(all);
    expect((await data(call("GET", "/tags/tidy"))).hidden).toBe(0);
  });
  it("keeps hidden tags when editing", async () => {
    await seed();
    await call("POST", "/tags/tidy", { min: 3 });
    const [item] = (await data(call("GET", "/bookmarks?q=mesh"))).bookmarks;
    expect((await data(call("PUT", `/bookmarks/${item.id}`, { tags: ["css"] }))).bookmark.keywords).toEqual([
      "mesh-gradient",
    ]);
  });
  it("maps AI tags to known variants and adds a single new one", async () => {
    await seed();
    aiRun = async () => ({
      response: {
        tags: ["Typefaces", "Cascading Style Sheets", "this is why I chose it", "my-site", "new-one", "new-two"],
      },
    });
    expect((await data(call("POST", "/suggest", { url: "https://www.mysite.com" }))).tags).toEqual([
      "font",
      "css",
      "new-one",
    ]);
  });
});

describe("import and export", () => {
  it("is repeatable, and the backup can be restored", async () => {
    const rows = Array.from(
      { length: 450 },
      (_, i) => `${i},WebPage,"Résumé ${i}",https://a.com/${i},,,"CSS,Web Design",2026-02-23T01:01:58Z`,
    );
    const csv = `id,type,title,url,content,note,tags,created\n${rows.join("\n")}\nq,Quotation,Quote,,,,,2026-02-23T01:01:58Z`;
    expect(await data(call("POST", "/import", csv))).toEqual({ imported: 450, duplicates: 0, skipped: ["Quote"] });
    expect(await data(call("POST", "/import", csv))).toMatchObject({ imported: 0, duplicates: 450 });
    expect((await data(call("GET", "/bookmarks?q=resume 44&offset=60"))).total).toBe(11);

    const backup = await (await call("GET", "/export")).text();
    await env.DB.exec("DELETE FROM bookmarks");
    expect(await data(call("POST", "/import", backup))).toMatchObject({ imported: 450 });
    expect((await data(call("GET", "/bookmarks"))).bookmarks[0]).toMatchObject({
      tags: ["css", "web-design"],
      created_at: "2026-02-23T01:01:58.000Z",
    });
  });
  it("explains invalid files", async () => {
    expect((await call("POST", "/import", "a,b\n1,2")).status).toBe(400);
    expect((await call("POST", "/import", "{bad")).status).toBe(400);
  });
});
