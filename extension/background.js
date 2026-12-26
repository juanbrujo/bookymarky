/**
 * Service worker of the extension: toolbar button, shortcut and context menu.
 *
 * @module
 */

import { getServer } from "./settings.js";

const POPUP = { width: 480, height: 720 };

/**
 * Runs on the page, only when asked to save it: reads the title, the selected text and the best image it already shows.
 *
 * @returns {{url: string, title: string, text: string, image: string}}
 */
function readPage() {
  /** @type {HTMLMetaElement | null} */
  const meta = document.querySelector('meta[property="og:image"],meta[name="twitter:image"]');
  const declared = meta?.content;
  const largest = [...document.images]
    .filter((image) => image.naturalWidth >= 300 && image.naturalHeight >= 200)
    .sort((a, b) => b.width * b.height - a.width * a.height)[0]?.currentSrc;
  return {
    url: location.href,
    title: document.title,
    text: String(getSelection()).slice(0, 1000),
    image: declared || (largest ?? "").slice(0, 3000),
  };
}

/**
 * Opens the app's save window. The data travels in the fragment (#), which never reaches the server's logs.
 *
 * @param {Record<string, string>} data - What is known about the page.
 * @param {number} [windowId] - Window to center the popup on.
 */
async function openSave(data, windowId) {
  const url = `${await getServer()}/save#${new URLSearchParams({ ...data, popup: "1" })}`;
  try {
    const around = await chrome.windows.get(windowId);
    await chrome.windows.create({
      url,
      type: "popup",
      ...POPUP,
      left: Math.max(0, Math.round(around.left + (around.width - POPUP.width) / 2)),
      top: Math.max(0, Math.round(around.top + 60)),
    });
  } catch {
    // Some browsers do not open popup windows from extensions.
    await chrome.tabs.create({ url });
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  // New tab or internal page: there is nothing to save, so open the library.
  if (!/^https?:/.test(tab.url ?? "")) return chrome.tabs.create({ url: await getServer() });
  let page = { url: tab.url, title: tab.title ?? "" };
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    if (result) page = result;
  } catch {
    // Pages that do not allow scripts (the Web Store, the PDF viewer): the link and the title are enough.
  }
  await openSave(page, tab.windowId);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // The first thing it needs is the address to save to.
  if (reason === "install") chrome.runtime.openOptionsPage();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "save-link",
      title: "Save link to bookymarky",
      contexts: ["link"],
      targetUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
});
chrome.contextMenus.onClicked.addListener(({ linkUrl }, tab) => openSave({ url: linkUrl }, tab?.windowId));
