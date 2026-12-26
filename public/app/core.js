/**
 * Shared helpers: DOM, API client, sign-in and toasts.
 *
 * @module
 */

import { busy, closeDialog, enterDialog, shake } from "./motion.js";
import { VERSION } from "./version.js";

const REPOSITORY = "https://github.com/juanbrujo/bookymarky";

/**
 * Creates an element without innerHTML: saved text is always inserted as text.
 *
 * @param {string} tag - Tag name.
 * @param {Record<string, any>} [props] - Attributes. `on*` functions become listeners; null, undefined and false are skipped.
 * @param {...any} children - Nodes, strings or arrays of them.
 * @returns {any} The element.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value);
    else if (name in el && typeof value !== "string") el[name] = value;
    else el.setAttribute(name, value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** Error answered by the API. `status` is 0 when there is no connection. */
export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/**
 * Sends a request to the API.
 *
 * @param {string} method
 * @param {string} path - Path after `/api`.
 * @param {any} [body] - Strings are sent as text; anything else, as JSON.
 * @returns {Promise<any>} The JSON answer.
 * @throws {ApiError}
 */
async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers:
        body === undefined ? {} : { "content-type": typeof body === "string" ? "text/plain" : "application/json" },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("You're offline. Check your connection and try again.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? "Something went wrong. Try again.", res.status, data);
  return data;
}

let pendingLogin = null;

/**
 * Calls the API. If the session expired, asks to sign in again and repeats the request.
 *
 * @param {string} method
 * @param {string} path - Path after `/api`.
 * @param {any} [body] - Strings are sent as text; anything else, as JSON.
 * @returns {Promise<any>} The JSON answer.
 * @throws {ApiError}
 */
export async function api(method, path, body) {
  try {
    return await request(method, path, body);
  } catch (error) {
    if (error.status !== 401) throw error;
    pendingLogin ??= askLogin().finally(() => {
      pendingLogin = null;
    });
    await pendingLogin;
    return request(method, path, body);
  }
}

const LOGIN_ERRORS = {
  denied: "That account doesn't have access.",
  failed: "Couldn't sign in with Google. Try again.",
};
const loginError = LOGIN_ERRORS[new URLSearchParams(location.search).get("login")] ?? "";

/** Asks to sign in with whichever method the server has active. */
async function askLogin() {
  const { method } = await request("GET", "/auth");
  return method === "google" ? askGoogle() : askPassword();
}

/**
 * Without a session there is nothing to show behind: Escape must not leave an empty screen.
 *
 * @param {HTMLElement} content
 * @returns {any} The open dialog. Set `done` before closing it.
 */
function loginDialog(content) {
  const dialog = h(
    "dialog",
    {
      class: "login",
      "aria-labelledby": "login-title",
      oncancel: (e) => e.preventDefault(),
      onclose: () => {
        if (!dialog.done) dialog.showModal();
      },
    },
    content,
  );
  document.body.append(dialog);
  dialog.showModal();
  enterDialog(dialog);
  // Decoration: if it cannot load, signing in works the same.
  const aurora = import("./aurora.js").then(({ showAurora }) => showAurora()).catch(() => null);
  dialog.addEventListener("close", async () => {
    if (dialog.done) (await aurora)?.();
  });
  return dialog;
}

/**
 * Leaves for Google and comes back to this same screen, so the promise never resolves.
 *
 * @returns {Promise<never>}
 */
function askGoogle() {
  const back = encodeURIComponent(location.pathname + location.search);
  loginDialog(
    h(
      "div",
      { class: "login-form" },
      h("h1", { id: "login-title" }, "bookymarky"),
      h("a", { class: "g-button g-button-primary", href: `/api/auth/google?back=${back}` }, "Sign in with Google"),
      h("p", { class: "g-hint", "data-tone": "danger", role: "alert" }, loginError),
      about(),
    ),
  );
  return new Promise(() => {});
}

/**
 * Creates the line with the installed version and the link to the source code.
 *
 * @returns {HTMLElement}
 */
export const about = () =>
  h(
    "p",
    { class: "about g-hint" },
    `v${VERSION} · `,
    h("a", { href: REPOSITORY, target: "_blank", rel: "noopener noreferrer" }, "Source on GitHub"),
  );

/**
 * Asks for the password until it is right.
 *
 * @returns {Promise<void>}
 */
function askPassword() {
  return new Promise((resolve) => {
    const message = h("p", { class: "g-hint", "data-tone": "danger", role: "alert" });
    const input = h("input", {
      class: "g-input",
      type: "password",
      name: "password",
      autocomplete: "current-password",
      required: true,
      id: "password",
    });
    const button = h("button", { class: "g-button g-button-primary", type: "submit" }, h("span", {}, "Sign in"));
    const dialog = loginDialog(
      h(
        "form",
        {
          class: "login-form",
          onsubmit: async (event) => {
            event.preventDefault();
            if (button.ariaBusy === "true") return;
            busy(button, true);
            message.textContent = "";
            try {
              await request("POST", "/login", { password: input.value });
              dialog.done = true;
              resolve();
              await closeDialog(dialog);
              dialog.remove();
            } catch (error) {
              message.textContent = error.message;
              input.select();
              shake(input);
            } finally {
              busy(button, false);
            }
          },
        },
        h("h1", { id: "login-title" }, "bookymarky"),
        h("input", { type: "text", name: "username", autocomplete: "username", value: "bookymarky", hidden: true }),
        h("label", { class: "g-label", for: "password" }, "Password"),
        input,
        message,
        button,
        about(),
      ),
    );
    input.focus();
  });
}

/**
 * Host of a URL without `www.`, or an empty string if it is not valid.
 *
 * @param {string} url
 */
export const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/**
 * Shows a short message that replaces the previous one.
 *
 * @param {string} text
 */
export const toast = (text) => window.georgToast?.show(text, { key: "app" });

/** The browser and PWA bar follows the chosen theme. */
window.georgTheme.onChange(paintBrowserBar);
paintBrowserBar();
function paintBrowserBar() {
  /** @type {HTMLMetaElement} */
  const meta = document.querySelector('meta[name="theme-color"]');
  meta.content = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
}

/** Registers the service worker. Without it the app still works, only not offline. */
export function registerWorker() {
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
}
