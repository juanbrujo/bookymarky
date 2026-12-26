/**
 * URL cleaning and the rules for which hosts the Worker may visit.
 *
 * @module
 */

const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|igshid|mc_cid|mc_eid|ref_src)$/i;
const MAX_URL = 4000;

/**
 * Normalizes an http(s) URL and removes tracking parameters.
 *
 * @param input - Untrusted value.
 * @returns The clean URL, or `null` if it is not a valid http(s) link.
 */
export function normalizeUrl(input: unknown): string | null {
  if (typeof input !== "string" || input.length > MAX_URL) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const tracked = [...url.searchParams.keys()].filter((k) => TRACKING.test(k));
  for (const key of tracked) url.searchParams.delete(key);
  return url.toString();
}

/** Host of a valid URL, without `www.`. */
export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/**
 * Only named public hosts are fetched. Blocks literal IPs, internal names,
 * unusual ports and URLs with a user or password (SSRF).
 *
 * @param url - Parsed URL.
 * @returns Whether the Worker may request it.
 */
export function isFetchable(url: URL): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".")) return false;
  return !/\.(localhost|local|internal|intranet|lan|home|corp|arpa)$/.test(host);
}
