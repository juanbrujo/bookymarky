/**
 * The save and edit form: link lookup, tag editor and cover picker.
 *
 * @module
 */

import { api, h, hostOf } from "./core.js";
import { icon } from "./icons.js";
import { busy, enterChip, leaveChip, shake } from "./motion.js";

const HOLD_MS = 900;
/** Saving right after pasting waits for the page's data, but no longer than this. */
const MAX_WAIT_MS = 8000;

/**
 * Keeps only the link when it comes inside a text, and adds a missing https://.
 *
 * @param {string} value - What the person pasted or typed.
 * @returns {string}
 */
function cleanUrl(value) {
  const text = value.trim();
  const inside = text.match(/https?:\/\/\S+/i)?.[0];
  if (inside) return inside;
  return /^[^\s/:@]+\.[^\s/:@.]{2,}([/?#]\S*)?$/.test(text) ? `https://${text}` : text;
}

/**
 * Tag editor: chips, autocomplete from existing tags, and proposals.
 *
 * @param {string[]} initial - Tags the bookmark already has.
 */
function tagEditor(initial) {
  let tags = [...initial];
  let proposals = [];
  let filled = [];
  const chips = h("div");
  /** One element per tag: a redraw only animates what changed. */
  const shown = new Map();
  let settled = false;
  const list = h("datalist", { id: "known-tags" });
  const input = h("input", {
    class: "g-input",
    type: "text",
    id: "tag-input",
    list: "known-tags",
    autocomplete: "off",
    autocapitalize: "none",
    enterkeyhint: "done",
  });
  const hint = h("div", { "aria-live": "polite" });
  let known = new Set();

  const add = (raw) => {
    for (const tag of raw
      .split(",")
      .map((t) =>
        t
          .trim()
          .toLowerCase()
          .replace(/^#+/, "")
          .replace(/[\s_/]+/g, "-"),
      )
      .filter(Boolean)) {
      if (!tags.includes(tag)) tags.push(tag);
    }
    render();
  };
  const commit = () => {
    if (input.value.trim()) add(input.value);
    input.value = "";
  };

  function render() {
    for (const [tag, el] of shown) {
      if (tags.includes(tag)) continue;
      shown.delete(tag);
      el.inert = true;
      leaveChip(el);
    }
    const fresh = tags
      .filter((tag) => !shown.has(tag))
      .map((tag) => {
        const el = h(
          "button",
          {
            type: "button",
            class: "g-chip",
            "data-tone": "accent",
            "aria-label": `Remove ${tag}`,
            onclick: () => {
              tags = tags.filter((t) => t !== tag);
              render();
              input.focus();
            },
          },
          tag,
          h("span", { "aria-hidden": "true" }, "×"),
        );
        shown.set(tag, el);
        return el;
      });
    chips.append(...fresh);
    if (settled) fresh.forEach(enterChip);
    const open = proposals.filter((t) => !tags.includes(t));
    hint.replaceChildren(
      ...(open.length
        ? [
            h("span", { class: "g-hint" }, "Suggested"),
            ...open.map((tag) =>
              h(
                "button",
                { type: "button", class: "g-chip proposal", onclick: () => add(tag) },
                `+ ${tag}`,
                known.size && !known.has(tag) ? h("span", { class: "g-hint" }, " new") : null,
              ),
            ),
            open.length > 1
              ? h(
                  "button",
                  {
                    type: "button",
                    class: "g-button g-button-ghost g-button-small",
                    onclick: () => add(open.join(",")),
                  },
                  "Add all",
                )
              : null,
          ].filter(Boolean)
        : []),
    );
  }

  input.addEventListener("keydown", (event) => {
    const { key: pressed } = event;
    if ((pressed === "Enter" && input.value.trim()) || pressed === ",") {
      event.preventDefault();
      commit();
    } else if (pressed === "Backspace" && !input.value && tags.length) {
      tags.pop();
      render();
    }
  });
  // Picking a suggestion adds it. Not on "change": leaving the field would move the Save button under the cursor and lose the click.
  input.addEventListener("input", ({ inputType }) => {
    if ((!inputType || inputType === "insertReplacementText") && known.has(input.value)) commit();
  });
  const ready = api("GET", "/tags")
    .then((r) => {
      known = new Set(r.tags.map((t) => t.name));
      list.append(...[...known].map((name) => h("option", { value: name })));
    })
    .catch(() => {});
  render();
  settled = true;

  return {
    el: h(
      "div",
      { class: "g-field" },
      h("label", { class: "g-label", for: "tag-input" }, "Tags"),
      input,
      list,
      h("div", { class: "chips" }, chips, hint),
    ),
    value: () => {
      commit();
      return tags;
    },
    set: (next) => {
      tags = [...next];
      render();
    },
    propose: (next) => {
      proposals = next;
      render();
    },
    /** Adds the tags already in use and leaves new ones as proposals. If the person already picked their own, it only proposes. */
    fill: async (next) => {
      await ready;
      proposals = next;
      if (tags.join() === filled.join()) {
        filled = next.filter((tag) => known.has(tag));
        tags = [...filled];
      }
      render();
    },
    waiting: () => {
      if (tags.join() === filled.join()) {
        tags = [];
        filled = [];
      }
      proposals = [];
      render();
      hint.replaceChildren(h("span", { class: "g-status", "data-status": "live" }, "Looking up title, image and tags"));
    },
  };
}

/**
 * Cover preview. With several candidates the person can choose; the ones that fail to load are dropped.
 *
 * @returns {{el: HTMLElement, value: () => string | undefined, waiting: () => void, offer: (next: string[]) => void, saved: (bookmark: Bookmark | null) => void}}
 */
function coverPicker() {
  let sources = [];
  let at = 0;
  const image = h("img", { alt: "Cover", onload: () => image.classList.remove("arriving") });
  const load = (src) => {
    image.classList.add("arriving");
    image.src = src;
  };
  const next = h("button", { type: "button", class: "g-button g-button-small" }, "Another image");
  const none = h("p", { class: "g-hint" }, "No image yet. We'll look again when you save.");
  const el = h("div", { class: "preview", hidden: true }, image, none, next);
  const show = () => {
    el.hidden = false;
    el.classList.remove("skeleton");
    image.hidden = !sources.length;
    none.hidden = Boolean(sources.length);
    next.hidden = sources.length < 2;
    if (sources.length) load(`/api/preview?url=${encodeURIComponent(sources[at])}`);
  };
  next.addEventListener("click", () => {
    at = (at + 1) % sources.length;
    show();
  });
  image.addEventListener("error", () => {
    if (!sources.length) return;
    sources.splice(at, 1);
    at = 0;
    show();
  });
  return {
    el,
    value: () => sources[at],
    /** Reserves the space from the start, so nothing moves when the image arrives. */
    waiting: () => {
      sources = [];
      el.hidden = false;
      image.hidden = none.hidden = next.hidden = true;
      el.classList.add("skeleton");
    },
    offer: (next) => {
      sources = [...next];
      at = 0;
      show();
    },
    saved: (bookmark) => {
      sources = [];
      el.classList.remove("skeleton");
      image.hidden = false;
      next.hidden = none.hidden = true;
      el.hidden = !bookmark?.cover;
      if (bookmark?.cover) load(`/api/covers/${bookmark.cover}`);
    },
  };
}

/**
 * Button that confirms a destructive action when held; releasing early cancels it. Works with mouse, touch and keyboard.
 *
 * @param {any} content - Text or icon.
 * @param {(button: HTMLButtonElement) => void} onConfirm
 * @param {Record<string, any>} [props] - More attributes.
 * @returns {any} The button.
 */
export function holdButton(content, onConfirm, props) {
  let timer = null;
  const button = h(
    "button",
    { class: "g-button g-button-danger hold", type: "button", ...props },
    h("span", {}, content),
  );
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    button.classList.remove("holding");
  };
  const start = () => {
    if (timer) return;
    button.classList.add("holding");
    timer = setTimeout(() => {
      stop();
      onConfirm(button);
    }, HOLD_MS);
  };
  const isPress = ({ key: pressed }) => pressed === "Enter" || pressed === " ";
  button.addEventListener("pointerdown", start);
  for (const type of ["pointerup", "pointerleave", "pointercancel", "blur"]) button.addEventListener(type, stop);
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  button.addEventListener("keydown", (event) => {
    if (isPress(event)) {
      event.preventDefault();
      start();
    }
  });
  button.addEventListener("keyup", (event) => {
    if (isPress(event)) stop();
  });
  return button;
}

/**
 * Archives a bookmark, or restores it if it already was.
 *
 * @param {Bookmark} bookmark
 * @returns {Promise<{action: "archived" | "restored", saved: Bookmark}>}
 */
export async function toggleArchive(bookmark) {
  const { bookmark: saved } = await api(bookmark.archived_at ? "DELETE" : "PUT", `/bookmarks/${bookmark.id}/archive`);
  return { action: saved.archived_at ? "archived" : "restored", saved };
}

/**
 * The one form for saving and editing.
 * onDone(bookmark, "saved" | "updated" | "archived" | "restored" | "deleted")
 */
export function bookmarkForm({ bookmark = null, url = "", title = "", text = "", image = "", onDone }) {
  let current = bookmark;
  let meta = null;
  let lookedUp = "";
  let filledTitle = "";
  let pending = Promise.resolve();
  const urlInput = h("input", {
    class: "g-input",
    type: "text",
    id: "f-url",
    required: true,
    spellcheck: "false",
    autocapitalize: "none",
    placeholder: "Paste a link",
    value: bookmark?.url ?? url,
    readOnly: Boolean(bookmark),
    autocomplete: "off",
    inputmode: "url",
  });
  const titleInput = h("input", {
    class: "g-input",
    type: "text",
    id: "f-title",
    maxlength: "300",
    value: bookmark?.title ?? title,
    autocomplete: "off",
  });
  const noteInput = h(
    "textarea",
    { class: "g-input", rows: "3", maxlength: "5000", "aria-label": "Note" },
    bookmark?.note ?? "",
  );
  /** Folded unless there is something written, so the form stays short. */
  const note = h(
    "details",
    { class: "note-field", open: Boolean(bookmark?.note) },
    h("summary", { class: "g-label" }, icon("chevron"), "Note"),
    noteInput,
  );
  note.querySelector("summary").addEventListener("click", () => {
    if (!note.open) requestAnimationFrame(() => noteInput.focus());
  });
  const tags = tagEditor(bookmark?.tags ?? []);
  const cover = coverPicker();
  const heading = h("h2", {}, bookmark ? "Edit" : "Save link");
  const message = h("p", { class: "g-hint", "data-tone": "danger", role: "alert" });
  const submitLabel = h("span", {}, bookmark ? "Save changes" : "Save");
  const submit = h("button", { class: "g-button g-button-primary", type: "submit" }, submitLabel);
  const remove = holdButton("Hold to delete", async (button) => {
    button.disabled = true;
    try {
      await api("DELETE", `/bookmarks/${current.id}`);
      onDone(current, "deleted");
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  });
  remove.hidden = !bookmark;
  const archiveLabel = h("span", {}, bookmark?.archived_at ? "Restore" : "Archive");
  const archive = h(
    "button",
    {
      class: "g-button",
      type: "button",
      hidden: !bookmark,
      onclick: async () => {
        archive.disabled = true;
        try {
          const { action, saved } = await toggleArchive(current);
          onDone(saved, action);
        } catch (error) {
          message.textContent = error.message;
          archive.disabled = false;
        }
      },
    },
    archiveLabel,
  );
  cover.saved(bookmark);

  function showExisting(existing) {
    current = existing;
    heading.textContent = existing.archived_at ? "You archived this" : "You already saved this";
    archiveLabel.textContent = existing.archived_at ? "Restore" : "Archive";
    urlInput.value = existing.url;
    urlInput.readOnly = true;
    titleInput.value = existing.title;
    noteInput.value = existing.note;
    note.open = Boolean(existing.note);
    tags.set([...new Set([...existing.tags, ...tags.value()])]);
    tags.propose([]);
    cover.saved(existing);
    submitLabel.textContent = "Save changes";
    archive.hidden = false;
    remove.hidden = false;
  }

  function lookup() {
    if (current) return;
    const target = cleanUrl(urlInput.value);
    if (target !== urlInput.value) urlInput.value = target;
    if (!target || target === lookedUp || !urlInput.checkValidity()) return;
    lookedUp = target;
    pending = complete(target);
  }

  async function complete(target) {
    meta = null;
    message.textContent = "";
    // What was filled in automatically can be replaced; what the person wrote cannot.
    if (titleInput.value === filledTitle) titleInput.value = filledTitle = "";
    titleInput.placeholder = "Looking up title";
    tags.waiting();
    cover.waiting();
    try {
      const found = await api("POST", "/suggest", { url: target, title: titleInput.value, text, image });
      if (current || target !== lookedUp) return;
      if (found.existing) return showExisting(found.existing);
      meta = found.meta;
      if (!titleInput.value) titleInput.value = filledTitle = meta.title || hostOf(found.url);
      cover.offer(meta.images);
      await tags.fill(found.tags);
    } catch (error) {
      if (target !== lookedUp) return;
      lookedUp = "";
      tags.propose([]);
      cover.offer([]);
      message.textContent = error.message;
    } finally {
      if (target === lookedUp || !lookedUp) titleInput.placeholder = "";
    }
  }
  // Pasting, dropping or autofilling starts right away. Typing waits until leaving the field or saving.
  urlInput.addEventListener("input", ({ inputType }) => {
    if (!inputType || /^insert(FromPaste|FromDrop|ReplacementText)$/.test(inputType)) lookup();
  });
  urlInput.addEventListener("change", lookup);

  const field = (id, label, input) =>
    h("div", { class: "g-field" }, h("label", { class: "g-label", for: id }, label), input);
  const form = h(
    "form",
    {
      class: bookmark ? "bookmark-form" : "bookmark-form new",
      onsubmit: async (event) => {
        event.preventDefault();
        if (submit.ariaBusy === "true") return;
        busy(submit, true);
        message.textContent = "";
        if (!current) {
          lookup();
          await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, MAX_WAIT_MS))]);
          // It turned out to be saved already: show it before changing it.
          if (current) return busy(submit, false);
        }
        const body = { title: titleInput.value, note: noteInput.value, tags: tags.value() };
        try {
          if (current) onDone((await api("PUT", `/bookmarks/${current.id}`, body)).bookmark, "updated");
          else
            onDone(
              (
                await api("POST", "/bookmarks", {
                  ...body,
                  url: urlInput.value,
                  description: meta?.description,
                  image: cover.value() ?? image,
                })
              ).bookmark,
              "saved",
            );
        } catch (error) {
          if (error.status === 409 && error.data.existing) showExisting(error.data.existing);
          else {
            message.textContent = error.message;
            shake(error.status === 400 ? urlInput : submit);
          }
        } finally {
          busy(submit, false);
        }
      },
    },
    heading,
    cover.el,
    field("f-url", "Link", urlInput),
    field("f-title", "Title", titleInput),
    tags.el,
    note,
    message,
    h("div", { class: "buttons" }, submit, h("div", { class: "buttons" }, archive, remove)),
  );

  if (!bookmark && url) lookup();
  return form;
}
