/**
 * Extension settings, stored on this computer only.
 *
 * @module
 */

const DEFAULT_SERVER = "http://localhost:8787";

/**
 * Cleans the app's address down to its origin. Requires HTTPS, except on this same computer.
 *
 * @param {string} input - What the person typed.
 * @returns {string | null} The origin, or null if it is not acceptable.
 */
export function cleanServer(input) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  return url.protocol === "https:" || (url.protocol === "http:" && local) ? url.origin : null;
}

/**
 * Reads the app's address.
 *
 * @returns {Promise<string>}
 */
export async function getServer() {
  const { server } = await chrome.storage.local.get("server");
  return typeof server === "string" ? server : DEFAULT_SERVER;
}
/**
 * Stores the app's address.
 *
 * @param {string} server - A value from {@link cleanServer}.
 */
export const setServer = (server) => chrome.storage.local.set({ server });
