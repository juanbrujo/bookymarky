/**
 * Bounded downloads from untrusted public sites.
 *
 * @module
 */

import { isFetchable } from "./url";

const MAX_REDIRECTS = 4;

/**
 * GETs a public site. Every hop is checked: it could redirect to an internal host (SSRF).
 *
 * @param start - Absolute URL to request.
 * @param accept - Value of the `Accept` header.
 * @param timeoutMs - Time limit for the whole chain of redirects, body included.
 * @returns The final response and its URL, or `null` if a hop is not allowed or there are too many.
 * @throws If the network fails or the time runs out.
 */
export async function fetchPublic(
  start: string,
  accept: string,
  timeoutMs: number,
): Promise<{ res: Response; url: URL } | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = new URL(start);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!isFetchable(url)) return null;
    const res = await fetch(url, {
      redirect: "manual",
      signal,
      headers: {
        accept,
        "accept-language": "en,es;q=0.8",
        "user-agent": "Mozilla/5.0 (compatible; bookmark-preview/1.0)",
      },
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    return { res, url };
  }
  return null;
}

/**
 * Reads a body of up to `max` bytes.
 *
 * @param body - Stream to read.
 * @param max - Largest size accepted, in bytes.
 * @returns The bytes, or `null` if the body is larger.
 */
export async function readLimited(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}
