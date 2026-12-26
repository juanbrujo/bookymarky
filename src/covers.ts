/**
 * Finds, validates and stores the cover image of each bookmark.
 *
 * @module
 */

import { type ImageInfo, readImageInfo } from "./image";
import { fetchMeta } from "./meta";
import { fetchPublic, readLimited } from "./net";
import { hostOf, isFetchable, normalizeUrl } from "./url";

/** Columns of a bookmark needed to look up its cover. */
export interface CoverRow {
  id: number;
  url: string;
  title: string;
  description: string;
  image: string;
  cover: string;
  cover_w: number;
  cover_h: number;
  checked_at: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 8000;
const MAX_CANDIDATES = 5;
/** Skips tracking pixels, favicons and spacers. */
const MIN_SIDE = 100;
const MAX_ASPECT = 5;

type Image = ImageInfo & { bytes: Uint8Array };

/**
 * Downloads an image and checks its real type and proportions.
 *
 * @param source - Untrusted image URL.
 * @returns The image, or `null` if it cannot be used as a cover.
 */
export async function downloadImage(source: string): Promise<Image | null> {
  const url = normalizeUrl(source);
  if (!url) return null;
  try {
    const page = await fetchPublic(url, "image/avif,image/webp,image/png,image/jpeg,image/gif", IMAGE_TIMEOUT_MS);
    if (!page?.res.ok || !page.res.body) {
      await page?.res.body?.cancel();
      return null;
    }
    const bytes = await readLimited(page.res.body, MAX_IMAGE_BYTES);
    const info = bytes && readImageInfo(bytes);
    if (!info || Math.min(info.width, info.height) < MIN_SIDE) return null;
    if (Math.max(info.width / info.height, info.height / info.width) > MAX_ASPECT) return null;
    return { ...info, bytes };
  } catch {
    return null;
  }
}

/**
 * Takes a screenshot of the page. "busy" means the plan limit was reached and it is worth retrying.
 *
 * @param browser - Browser Run binding.
 * @param url - Page to capture.
 * @returns The screenshot, "busy", or `null` if it failed.
 */
async function capture(browser: BrowserRun, url: string): Promise<Image | "busy" | null> {
  if (!isFetchable(new URL(url))) return null;
  try {
    const res = await browser.quickAction("screenshot", {
      url,
      viewport: { width: 1280, height: 800 },
      gotoOptions: { waitUntil: "networkidle2", timeout: 10_000 },
      waitForTimeout: 700,
      bestAttempt: true,
      screenshotOptions: { type: "webp", quality: 80 },
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      return res.status === 429 ? "busy" : null;
    }
    const bytes = await readLimited(res.body, MAX_IMAGE_BYTES);
    const info = bytes && readImageInfo(bytes);
    return info ? { ...info, bytes } : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(JSON.stringify({ message: "screenshot failed", error: message }));
    return /429|rate limit|limit exceeded/i.test(message) ? "busy" : null;
  }
}

/** An image and the address it came from; a screenshot has no address. */
interface Found {
  source: string;
  image: Image;
}

/** Tries the candidates in order and stops at the first one that works. */
async function firstImage(candidates: string[]): Promise<Found | null> {
  for (const source of candidates) {
    const image = await downloadImage(source);
    if (image) return { source, image };
  }
  return null;
}

/**
 * Finds the cover, stores it in R2 and fills in a missing title or description.
 * Never overwrites what the person wrote. checked_at stays empty when it needs a retry.
 *
 * @param env - Worker bindings.
 * @param row - Bookmark to complete.
 * @returns The updated bookmark, or `null` if it no longer exists.
 */
export async function enrich<T extends CoverRow>(env: Env, row: T): Promise<T | null> {
  let found = row.cover || !row.image ? null : await firstImage([row.image]);
  let title = "";
  let description = "";
  let busy = false;
  if ((!row.cover && !found) || !row.description) {
    const meta = await fetchMeta(row.url);
    ({ title, description } = meta);
    if (!row.cover) found ??= await firstImage(meta.images.filter((src) => src !== row.image).slice(0, MAX_CANDIDATES));
    if (!row.cover && !found && meta.readable) {
      const shot = await capture(env.BROWSER, row.url);
      busy = shot === "busy";
      if (shot && shot !== "busy") found = { source: "", image: shot };
      else if (!busy && meta.icon) found = await firstImage([meta.icon]);
    }
  }

  const name = found ? crypto.randomUUID() : "";
  if (found) await env.COVERS.put(name, found.image.bytes, { httpMetadata: { contentType: found.image.type } });
  const updated = await env.DB.prepare(
    `UPDATE bookmarks SET
       image = CASE WHEN cover = '' AND ?2 <> '' THEN ?2 ELSE image END,
       cover_w = CASE WHEN cover = '' THEN ?4 ELSE cover_w END,
       cover_h = CASE WHEN cover = '' THEN ?5 ELSE cover_h END,
       cover = CASE WHEN cover = '' THEN ?3 ELSE cover END,
       description = CASE description WHEN '' THEN ?6 ELSE description END,
       title = CASE WHEN title = ?7 AND ?8 <> '' THEN ?8 ELSE title END,
       checked_at = ?9
     WHERE id = ?1 RETURNING *`,
  )
    .bind(
      row.id,
      found?.source ?? "",
      name,
      found?.image.width ?? 0,
      found?.image.height ?? 0,
      description,
      hostOf(row.url),
      title,
      busy ? "" : new Date().toISOString(),
    )
    .first<T>();
  // Another request won the race, or the bookmark was deleted meanwhile.
  if (name && updated?.cover !== name) await env.COVERS.delete(name);
  return updated;
}
