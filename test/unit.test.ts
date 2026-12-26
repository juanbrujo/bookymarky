import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadImage } from "../src/covers";
import { readImageInfo } from "../src/image";
import { parseCsv, parseImport } from "../src/import";
import { fetchMeta } from "../src/meta";
import { normalizeTag, normalizeTags, parseAiTags, suggestFromLibrary } from "../src/tags";
import { canonicalizer } from "../src/tidy";
import { isFetchable, normalizeUrl } from "../src/url";

afterEach(() => vi.unstubAllGlobals());

describe("tags", () => {
  it("merges variants", () => {
    expect(
      normalizeTags(["Open Source", "open-source", "#open_source", " UI/UX ", "Café", "C++", "Node.js", "--", 3]),
    ).toEqual(["open-source", "ui-ux", "café", "c++", "node.js"]);
    expect(normalizeTag("<img onerror=x>")).toBe("img-onerrorx");
  });
  it("reads the AI answer as an object or as text", () => {
    expect(parseAiTags({ response: { tags: ["Web Design"] } })).toEqual(["web-design"]);
    expect(parseAiTags({ response: 'Done: {"tags":["css"]}' })).toEqual(["css"]);
    expect(parseAiTags({ response: { subject: "Cooking", tags: ["css"], new_tag: "Recipes" } })).toEqual([
      "css",
      "recipes",
    ]);
    expect(parseAiTags({ response: { tags: [], new_tag: "" } })).toEqual([]);
    expect(parseAiTags({ response: "nothing" })).toEqual([]);
    expect(parseAiTags(null)).toEqual([]);
  });
  it("suggests existing tags by whole word and by site", () => {
    const library = ["typography", "ai", "cooking", "web-design"].map((name) => ({ name, count: 3 }));
    const page = { url: "https://x.com/a", title: "Typography for web design", description: "maintain", text: "" };
    expect(suggestFromLibrary(page, library, [["fonts"], ["fonts"], ["other"]]).sort()).toEqual([
      "fonts",
      "typography",
      "web-design",
    ]);
  });
});

describe("canonicalizer", () => {
  it("picks the most used variant and does not confuse similar words", () => {
    const fix = canonicalizer([
      { name: "fonts", count: 2 },
      { name: "font", count: 9 },
      { name: "artificial-intelligence", count: 5 },
      { name: "ai", count: 4 },
      { name: "css", count: 3 },
    ]);
    expect(["fonts", "typeface", "ai", "css", "cs", "constructor", "canvas"].map(fix)).toEqual([
      "font",
      "font",
      "artificial-intelligence",
      "css",
      "cs",
      "constructor",
      "canvas",
    ]);
  });
});

describe("url", () => {
  it("removes tracking and rejects dangerous schemes", () => {
    expect(normalizeUrl(" https://a.com/x?utm_source=n&id=2#s ")).toBe("https://a.com/x?id=2#s");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "hello", null])
      expect(normalizeUrl(bad)).toBeNull();
  });
  it("only fetches public hosts", () => {
    expect(isFetchable(new URL("https://example.com/"))).toBe(true);
    for (const bad of [
      "http://localhost/",
      "http://127.0.0.1/",
      "http://2130706433/",
      "http://0x7f.1/",
      "http://[::1]/",
      "http://169.254.169.254/",
      "http://x.internal/",
      "http://nas.local./",
      "http://a.com:8080/",
      "http://u:p@a.com/",
      "ftp://a.com/",
    ])
      expect(isFetchable(new URL(bad)), bad).toBe(false);
  });
});

describe("import", () => {
  it("parses quotes, commas and line breaks", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","l1\nl2"\r\n\r\n')).toEqual([
      ["a", "b"],
      ['x, "y"', "l1\nl2"],
    ]);
  });
  it("reads the mymind format", () => {
    const { items, skipped } = parseImport(
      'id,type,title,url,content,note,tags,created\n1,WebPage,,https://www.a.com/,,,"Open Source,open-source,CSS",2026-02-23T01:01:58Z\n2,Quotation,A quote,,,,,2026-02-23T01:01:58Z\n',
    );
    expect(items).toMatchObject([
      { title: "a.com", tags: ["open-source", "css"], created_at: "2026-02-23T01:01:58.000Z" },
    ]);
    expect(skipped).toEqual(["A quote"]);
  });
  it("rejects unknown files", () => {
    expect(() => parseImport("a,b\n1,2")).toThrow("url column");
    expect(() => parseImport('{"x":1}')).toThrow("backup");
  });
});

describe("fetchMeta", () => {
  const html = (body: string) => new Response(body, { headers: { "content-type": "text/html" } });
  it("extracts and decodes metadata", async () => {
    vi.stubGlobal("fetch", async () =>
      html(
        '<head><title>T</title><meta property="og:title" content="A &amp; B"><meta name="description" content="Caf&#233;  bar"><meta property="og:image" content="/i.png"></head>',
      ),
    );
    expect(await fetchMeta("https://a.com/p")).toEqual({
      title: "A & B",
      description: "Café bar",
      images: ["https://a.com/i.png"],
      icon: "",
      readable: true,
    });
  });
  it("without og:image uses large page images and skips logos", async () => {
    vi.stubGlobal("fetch", async () =>
      html(
        '<head><link rel="apple-touch-icon" href="/touch.png"></head><img src="/logo.png" width="400"><img src="/x.gif" width="1"><img src="/photo.jpg" width="800">',
      ),
    );
    expect(await fetchMeta("https://a.com/")).toMatchObject({
      images: ["https://a.com/photo.jpg"],
      icon: "https://a.com/touch.png",
    });
  });
  it("knows the YouTube thumbnail", async () => {
    vi.stubGlobal("fetch", async () => html("<title>- YouTube</title>"));
    expect((await fetchMeta("https://www.youtube.com/watch?v=TXXU9agWcPU")).images[0]).toBe(
      "https://i.ytimg.com/vi/TXXU9agWcPU/maxresdefault.jpg",
    );
    expect((await fetchMeta("https://www.youtube.com/watch?v=../../x")).images).toEqual([]);
  });
  it("does not follow redirects to internal hosts", async () => {
    const mock = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
    );
    vi.stubGlobal("fetch", mock);
    expect((await fetchMeta("https://a.com/")).title).toBe("");
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("cuts huge pages short and tolerates failures", async () => {
    vi.stubGlobal("fetch", async () => html(`<head><title>Ok</title></head>${"x".repeat(2_000_000)}`));
    expect((await fetchMeta("https://a.com/")).title).toBe("Ok");
    vi.stubGlobal("fetch", async () => {
      throw new Error("network");
    });
    expect((await fetchMeta("https://a.com/")).title).toBe("");
  });
});

describe("images", () => {
  const bytes = (size: number, parts: [number, number[] | string][]) => {
    const b = new Uint8Array(size);
    for (const [at, part] of parts) b.set(typeof part === "string" ? new TextEncoder().encode(part) : part, at);
    return b;
  };
  const png = bytes(64, [
    [0, [0x89, 0x50, 0x4e, 0x47]],
    [16, [0, 0, 4, 0xb0, 0, 0, 2, 0x76]],
  ]);
  it("reads the type and size of each format", () => {
    expect(readImageInfo(png)).toEqual({ type: "image/png", width: 1200, height: 630 });
    expect(
      readImageInfo(bytes(64, [[0, [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, 2, 0x76, 4, 0xb0]]])),
    ).toEqual({ type: "image/jpeg", width: 1200, height: 630 });
    expect(
      readImageInfo(
        bytes(64, [
          [0, "GIF89a"],
          [6, [0xb0, 4, 0x76, 2]],
        ]),
      ),
    ).toEqual({ type: "image/gif", width: 1200, height: 630 });
    expect(
      readImageInfo(
        bytes(64, [
          [0, "RIFF"],
          [8, "WEBPVP8X"],
          [24, [0xaf, 4, 0, 0x75, 2, 0]],
        ]),
      ),
    ).toEqual({ type: "image/webp", width: 1200, height: 630 });
    expect(
      readImageInfo(
        bytes(128, [
          [4, "ftypavif"],
          [40, "ispe"],
          [48, [0, 0, 4, 0xb0, 0, 0, 2, 0x76]],
        ]),
      ),
    ).toEqual({ type: "image/avif", width: 1200, height: 630 });
  });
  it("rejects SVG, HTML and truncated files", () => {
    for (const text of [
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
      "<!doctype html><script>alert(1)</script>",
      "GIF",
    ]) {
      expect(readImageInfo(new TextEncoder().encode(text))).toBeNull();
    }
  });
  it("ignores Content-Type and rejects internal hosts and tiny or huge images", async () => {
    const serve = (body: Uint8Array) =>
      vi.stubGlobal("fetch", async () => new Response(body, { headers: { "content-type": "text/html" } }));
    serve(png);
    expect((await downloadImage("https://a.com/x"))?.type).toBe("image/png");
    expect(await downloadImage("http://127.0.0.1/x.png")).toBeNull();
    serve(
      bytes(64, [
        [0, [0x89, 0x50, 0x4e, 0x47]],
        [16, [0, 0, 0, 1, 0, 0, 0, 1]],
      ]),
    );
    expect(await downloadImage("https://a.com/pixel.png")).toBeNull();
    serve(bytes(9 * 1024 * 1024, [[0, [...png]]]));
    expect(await downloadImage("https://a.com/huge.png")).toBeNull();
  });
});
