/**
 * Extracts the title, description and images of a web page.
 *
 * @module
 */

import { fetchPublic } from "./net";

/** What a page says about itself. */
export interface Meta {
  title: string;
  description: string;
  /** Cover candidates, best first. */
  images: string[];
  /** Site icon: the last resort, after the screenshot. */
  icon: string;
  /** The page answered well: a screenshot would show content, not an error or a block. */
  readable: boolean;
}

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 8000;
const MIN_IMG_WIDTH = 200;
const MAX_PAGE_IMAGES = 3;
const NOT_A_COVER = /\.svg(\?|$)|logo|icon|avatar|sprite|badge|emoji|pixel|spacer/i;
const empty = (): Meta => ({ title: "", description: "", images: [], icon: "", readable: false });

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * Decodes numeric HTML entities and the most common named ones.
 *
 * @param text - Text from an HTML attribute or element.
 * @returns The decoded text. Unknown entities stay as they are.
 */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (match, hex, dec, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? match;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/** Decodes entities, collapses whitespace and shortens. */
const clean = (text: string, max: number) => decodeEntities(text).replace(/\s+/g, " ").trim().slice(0, max);

/**
 * YouTube hides the thumbnail from bots, but its address is known.
 *
 * @param url - Page address.
 * @returns Thumbnail addresses, or an empty list for anything but a YouTube video.
 */
function youtubeThumbnails(url: URL): string[] {
  const host = url.hostname.replace(/^(www|m)\./, "");
  const id =
    host === "youtu.be"
      ? url.pathname.slice(1)
      : host === "youtube.com"
        ? (url.searchParams.get("v") ?? url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/)?.[1])
        : undefined;
  if (!id || !/^[\w-]{11}$/.test(id)) return [];
  return ["maxresdefault", "hqdefault"].map((size) => `https://i.ytimg.com/vi/${id}/${size}.jpg`);
}

/**
 * Reads a page's title, description and images. Never throws: with no data it returns empty values.
 *
 * @param target - Normalized page URL.
 * @returns The page's metadata.
 */
export async function fetchMeta(target: string): Promise<Meta> {
  try {
    const page = await fetchPublic(target, "text/html,application/xhtml+xml,image/*;q=0.8", TIMEOUT_MS);
    if (!page) return empty();
    const { res, url } = page;
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !res.body || !/html/i.test(type)) {
      await res.body?.cancel();
      // A direct link to an image is its own cover.
      return res.ok && /^image\//i.test(type) ? { ...empty(), images: [url.href] } : empty();
    }

    const found: Record<string, string> = {};
    const pageImages: string[] = [];
    let title = "";
    let touchIcon = "";
    const parsed = new HTMLRewriter()
      .on("head > title", {
        text(t) {
          if (title.length < 1000) title += t.text;
        },
      })
      .on("meta", {
        element(el) {
          const name = (el.getAttribute("property") ?? el.getAttribute("name") ?? "").toLowerCase();
          const content = el.getAttribute("content");
          if (name && content && !found[name]) found[name] = content;
        },
      })
      .on("link[href]", {
        element(el) {
          const rel = (el.getAttribute("rel") ?? "").toLowerCase();
          if (rel === "image_src") found.image_src ??= el.getAttribute("href")!;
          if (rel.startsWith("apple-touch-icon")) touchIcon = el.getAttribute("href")!;
        },
      })
      .on("img[src]", {
        element(el) {
          const src = el.getAttribute("src")!;
          const width = parseInt(el.getAttribute("width") ?? "", 10);
          if (pageImages.length >= MAX_PAGE_IMAGES || width < MIN_IMG_WIDTH) return;
          if (NOT_A_COVER.test(`${src} ${el.getAttribute("class") ?? ""} ${el.getAttribute("alt") ?? ""}`)) return;
          pageImages.push(src);
        },
      })
      .transform(new Response(res.body, { headers: { "content-type": "text/html" } }));

    const reader = parsed.body!.getReader();
    for (let read = 0; read < MAX_BYTES; ) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      // With the cover and the texts found, the rest of the page is not needed.
      if (found["og:image"] && (found["og:description"] ?? found.description) && title) break;
    }
    await reader.cancel().catch(() => {});

    const absolute = (source: string | undefined) => {
      const image = source ? URL.parse(decodeEntities(source).trim(), url) : null;
      return image && /^https?:$/.test(image.protocol) && image.href.length <= 4000 ? image.href : "";
    };
    const sources = [
      ...youtubeThumbnails(url),
      found["og:image:secure_url"],
      found["og:image"],
      found["twitter:image"],
      found["twitter:image:src"],
      found.image_src,
      ...pageImages,
    ];
    return {
      title: clean(found["og:title"] ?? title, 300),
      description: clean(found["og:description"] ?? found.description ?? "", 600),
      images: [...new Set(sources.map(absolute).filter(Boolean))],
      icon: absolute(touchIcon),
      readable: true,
    };
  } catch {
    return empty();
  }
}
