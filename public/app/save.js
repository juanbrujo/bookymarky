/**
 * The save window, opened by the bookmarklet, the extension and the Share menu.
 *
 * @module
 */

import { api, h, registerWorker } from "./core.js";
import { bookmarkForm } from "./form.js";
import { icon } from "./icons.js";
import { settle } from "./motion.js";

// The bookmarklet uses the fragment (#), which never reaches the server or its logs.
// Android's Share menu uses the query.
// Signing in with Google leaves this page and comes back without the link: the tab keeps it meanwhile.
let source = location.hash.length > 1 ? location.hash.slice(1) : location.search;
if (/(^|[?&])(url|text)=/.test(source)) sessionStorage.setItem("pending", source);
else source = sessionStorage.getItem("pending") ?? "";
const params = new URLSearchParams(source);
const text = params.get("text") ?? "";
// Many Android apps put the link inside the text.
const url = params.get("url") || (text.match(/https?:\/\/\S+/)?.[0] ?? "");
history.replaceState(null, "", "/save");
// If the window stayed open, another click on the bookmarklet only changes the fragment.
addEventListener("hashchange", () => location.reload());

const root = document.querySelector("#save");
const words = {
  saved: "Saved",
  updated: "Changes saved",
  archived: "Archived",
  restored: "Back in the library",
  deleted: "Deleted",
};

try {
  await api("GET", "/session");
  sessionStorage.removeItem("pending");
  root.replaceChildren(
    bookmarkForm({
      url,
      text,
      title: params.get("title") ?? "",
      image: params.get("image") ?? "",
      onDone: (_, action) => {
        const mark = h("div", { class: "g-empty-icon" }, icon("check"));
        root.replaceChildren(
          h(
            "div",
            { class: "g-empty fade-in" },
            mark,
            h("h1", { class: "g-empty-title" }, words[action]),
            h("div", { class: "g-empty-actions" }, h("a", { class: "g-button", href: "/" }, "See all bookmarks")),
          ),
        );
        settle(mark);
        if (window.opener || window.name === "bookymarky" || params.has("popup")) setTimeout(() => window.close(), 700);
      },
    }),
  );
  /** @type {HTMLElement | null} */
  const first = document.querySelector(url ? "#tag-input" : "#f-url");
  first?.focus();
} catch (error) {
  root.replaceChildren(h("p", { class: "g-alert", "data-tone": "danger", role: "alert" }, error.message));
}
registerWorker();
