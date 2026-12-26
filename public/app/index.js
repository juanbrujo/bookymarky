/**
 * The library screen: masonry, search, filters and settings.
 *
 * @module
 */

import { about, api, h, hostOf, registerWorker, toast } from "./core.js";
import { bookmarkForm, holdButton, toggleArchive } from "./form.js";
import { icon } from "./icons.js";
import {
  arrive,
  busy,
  closeDialog,
  dragToClose,
  enterDialog,
  enterRow,
  leaveRow,
  play,
  pop,
  resize,
  SPRING,
  settle,
  slidingThumb,
} from "./motion.js";

const $ = (selector) => document.querySelector(selector);
const results = $("#results");
const statusLine = $("#status");
const TOP_TAGS = 24;
const PRELOAD_PX = 1200;
const MIN_COLUMN = 264;
const GAP = 16;
const ROW_GAP = 24;
/** A cover taller than this is cropped from the top, so it never fills the screen. */
const MIN_RATIO = 0.62;
/** Cloudflare's free plan allows one screenshot every 10 seconds. */
const CAPTURE_PAUSE_MS = 11_000;
/** How long the check stays after copying a link. */
const COPIED_MS = 1600;
const SORTS = ["recent", "oldest", "title"];

const query = new URLSearchParams(location.search);
const state = {
  q: query.get("q") ?? "",
  tags: query.getAll("tag"),
  archived: query.has("archived"),
  sort: SORTS.includes(query.get("sort")) ? query.get("sort") : "recent",
  allTags: [],
  showAllTags: false,
  loaded: 0,
  total: 0,
  view: localStorage.getItem("view") === "list" ? "list" : "grid",
};
let run = 0;
let loading = false;

const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Builds the query shared by the address bar and the API.
 *
 * @returns {URLSearchParams}
 */
function searchParams() {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  for (const tag of state.tags) params.append("tag", tag);
  if (state.archived) params.set("archived", "1");
  if (state.sort !== "recent") params.set("sort", state.sort);
  return params;
}

/**
 * Adds or removes a tag from the filter and reloads.
 *
 * @param {string} tag
 */
function toggleTag(tag) {
  state.tags = state.tags.includes(tag) ? state.tags.filter((t) => t !== tag) : [...state.tags, tag];
  renderTags();
  load(true);
}

// --- Cards and masonry ---

/**
 * Creates a bookmark's cover: its image, a placeholder while it is looked up, or the site's name.
 *
 * @param {Bookmark} bookmark
 * @param {string} host
 * @returns {HTMLElement}
 */
function coverOf(bookmark, host) {
  const box = h("span", { class: "cover" });
  if (bookmark.cover) {
    box.style.setProperty("--ratio", Math.max(bookmark.cover_w / bookmark.cover_h, MIN_RATIO));
    const image = h("img", {
      class: "arriving",
      alt: "",
      loading: "lazy",
      decoding: "async",
      onload: () => image.classList.remove("arriving"),
    });
    image.src = `/api/covers/${bookmark.cover}`;
    box.append(image);
  } else if (!bookmark.checked_at) {
    box.classList.add("skeleton");
  } else {
    box.classList.add("plain");
    box.append(h("span", { class: "display" }, host.split(".").slice(0, -1).join(".") || host));
  }
  return box;
}

/**
 * Creates the button that copies a bookmark's link. The icon turns into a check for a moment (georg-ds: Copy button).
 *
 * @param {Bookmark} bookmark
 * @returns {HTMLElement}
 */
function copyButton(bookmark) {
  let timer;
  const swap = h("span", { class: "g-copy-swap" }, icon("link"), icon("check"));
  swap.firstElementChild.classList.add("g-copy-idle");
  swap.lastElementChild.classList.add("g-copy-done");
  const button = h(
    "button",
    {
      type: "button",
      class: "g-button g-button-icon g-copy",
      title: "Copy link",
      "aria-label": `Copy link of ${bookmark.title}`,
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(bookmark.url);
        } catch {
          return toast("Couldn't copy the link");
        }
        button.dataset.copied = "";
        clearTimeout(timer);
        timer = setTimeout(() => delete button.dataset.copied, COPIED_MS);
        toast("Link copied");
      },
    },
    swap,
  );
  return button;
}

/**
 * Creates the buttons of a card: copy link, archive or restore, edit, and delete.
 *
 * @param {Bookmark} bookmark
 * @returns {HTMLElement}
 */
function cardActions(bookmark) {
  const verb = bookmark.archived_at ? "Restore" : "Archive";
  const run = async (button, work, action) => {
    button.disabled = true;
    try {
      await work();
      leave(bookmark, action);
    } catch (error) {
      button.disabled = false;
      toast(error.message);
    }
  };
  const small = (name, title, onclick) =>
    h(
      "button",
      { type: "button", class: "g-button g-button-icon", title, "aria-label": `${title} ${bookmark.title}`, onclick },
      icon(name),
    );
  const remove = holdButton(
    icon("trash"),
    (button) => run(button, () => api("DELETE", `/bookmarks/${bookmark.id}`), "deleted"),
    {
      class: "g-button g-button-icon g-button-danger hold",
      title: "Hold to delete",
      "aria-label": `Hold to delete ${bookmark.title}`,
      // Fires only when it was released early: a completed hold disables the button.
      onclick: () => toast("Keep holding to delete"),
    },
  );
  return h(
    "div",
    { class: "cardactions" },
    copyButton(bookmark),
    small(bookmark.archived_at ? "restore" : "archive", verb, ({ currentTarget }) =>
      run(currentTarget, () => toggleArchive(bookmark), bookmark.archived_at ? "restored" : "archived"),
    ),
    small("pencil", "Edit", () => openForm({ bookmark })),
    remove,
  );
}

/**
 * Creates a bookmark's card.
 *
 * @param {Bookmark} bookmark
 * @returns {any} The element. `version` tells whether it is up to date, and `spot` where it is.
 */
function card(bookmark) {
  const host = hostOf(bookmark.url);
  const el = h(
    "article",
    { class: "card", "data-id": String(bookmark.id) },
    h(
      "a",
      { class: "main", href: bookmark.url, target: "_blank", rel: "noopener noreferrer" },
      coverOf(bookmark, host),
      h(
        "span",
        { class: "text" },
        h("span", { class: "title" }, bookmark.title),
        h("span", { class: "meta mono" }, `${host} · ${day.format(new Date(bookmark.created_at))}`),
      ),
    ),
    bookmark.note && h("p", { class: "note" }, bookmark.note),
    h(
      "div",
      { class: "cardtags" },
      bookmark.tags.slice(0, 3).map((tag) =>
        h(
          "button",
          {
            type: "button",
            class: "g-chip",
            onclick: () => {
              if (!state.tags.includes(tag)) toggleTag(tag);
            },
          },
          tag,
        ),
      ),
    ),
    cardActions(bookmark),
  );
  el.version = JSON.stringify(bookmark);
  return el;
}

/** Cards on screen, without the ones that are leaving. */
const cards = () => [...results.children].filter((el) => !el.inert);

/**
 * Places each card in the shortest column, in order: the newest always stays on top.
 * Cards already there can slide; the ones out of view jump into place.
 *
 * @param {boolean} [moving] - Whether the cards slide to their new place.
 * @returns {any[]} The cards in view.
 */
function layout(moving = false) {
  const list = cards();
  const grid = state.view === "grid";
  let targets;
  if (grid) {
    const width = results.clientWidth;
    const count = Math.max(1, Math.floor((width + GAP) / (MIN_COLUMN + GAP)));
    const column = (width - GAP * (count - 1)) / count;
    results.style.setProperty("--column", `${column}px`);
    const sizes = list.map((el) => el.offsetHeight);
    const bottoms = new Array(count).fill(0);
    targets = sizes.map((size) => {
      const target = bottoms.indexOf(Math.min(...bottoms));
      const spot = { x: target * (column + GAP), y: bottoms[target], size };
      bottoms[target] += size + ROW_GAP;
      return spot;
    });
    results.style.height = `${Math.max(...bottoms)}px`;
  } else {
    results.style.height = "";
    targets = list.map((el) => ({ x: 0, y: el.offsetTop, size: el.offsetHeight }));
  }
  const top = results.getBoundingClientRect().top;
  const visible = ({ y, size }) => top + y < innerHeight && top + y + size > 0;
  list.forEach((el, i) => {
    const to = targets[i];
    const from = el.spot;
    el.spot = to;
    if (from && from.x === to.x && from.y === to.y) return;
    // In the grid, translate is the position; in the list, only the distance left to travel.
    const rest = grid ? `${to.x}px ${to.y}px` : "0px 0px";
    if (moving && from && (visible(from) || visible(to))) {
      play(
        el,
        { translate: grid ? [getComputedStyle(el).translate, rest] : [`0px ${from.y - to.y}px`, rest] },
        SPRING.panel,
      );
    } else {
      for (const animation of el.getAnimations()) animation.cancel();
      el.style.translate = rest;
    }
  });
  return list.filter((el) => visible(el.spot));
}

/**
 * Removes a card. It stays in place while it fades, so the rest can move right away.
 *
 * @param {any} el
 */
function dismiss(el) {
  const box = el.getBoundingClientRect();
  if (box.bottom < 0 || box.top > innerHeight) return el.remove();
  el.inert = true;
  if (state.view === "list") el.style.top = `${el.spot.y}px`;
  leaveRow(el).then(() => el.remove());
}

/**
 * Leaves exactly these bookmarks on screen, reusing the cards that did not change.
 *
 * @param {Bookmark[]} bookmarks
 * @param {number} [arrivedId] - The one just saved, which gets its own entrance.
 */
function show(bookmarks, arrivedId) {
  const old = new Map(cards().map((el) => [el.dataset.id, el]));
  const next = bookmarks.map((bookmark) => {
    const el = old.get(String(bookmark.id));
    if (el?.version !== JSON.stringify(bookmark)) return card(bookmark);
    old.delete(el.dataset.id);
    return el;
  });
  const kept = new Set(next.filter((el) => el.spot));
  for (const el of old.values()) dismiss(el);
  let at = results.firstElementChild;
  for (const el of next) {
    while (at?.inert) at = at.nextElementSibling;
    if (el === at) at = at.nextElementSibling;
    else results.insertBefore(el, at);
  }
  const visible = layout(true);
  for (const [i, el] of visible.filter((el) => !kept.has(el)).entries()) {
    if (el.dataset.id === String(arrivedId)) arrive(el);
    else enterRow(el, i);
  }
}

/**
 * Swaps a card for its updated version without moving it.
 *
 * @param {Bookmark} bookmark
 */
function replaceCard(bookmark) {
  const old = cards().find((el) => el.dataset.id === String(bookmark.id));
  if (!old) return;
  const fresh = card(bookmark);
  fresh.spot = old.spot;
  fresh.style.translate = getComputedStyle(old).translate;
  const wash = old.querySelector(".wash");
  if (wash) fresh.append(wash);
  old.replaceWith(fresh);
  layout(true);
}

// --- Pending covers ---

/**
 * Looks up missing covers. One tab at a time, and rate-limited screenshots go last, with a pause.
 *
 * @returns {Promise<void>}
 */
function fetchCovers() {
  const work = async (lock) => {
    if (!lock) return;
    const line = $("#covers");
    const { ids } = await api("GET", "/covers/pending");
    const queue = [...ids];
    const later = [];
    let done = 0;
    const check = async (id) => {
      const result = await api("POST", `/bookmarks/${id}/refresh`).catch(() => null);
      if (result && !result.bookmark.checked_at) return false;
      done++;
      line.textContent = `Finding covers, ${done} of ${ids.length}`;
      if (result) replaceCard(result.bookmark);
      return true;
    };
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift();
        if (!(await check(id))) later.push(id);
      }
    };
    line.textContent = `Finding covers, 0 of ${ids.length}`;
    line.hidden = !ids.length;
    await Promise.all([worker(), worker(), worker(), worker()]);
    for (const id of later) {
      await wait(CAPTURE_PAUSE_MS);
      await check(id);
    }
    line.hidden = true;
  };
  const run = navigator.locks ? navigator.locks.request("covers", { ifAvailable: true }, work) : work(true);
  return run.catch(() => {
    $("#covers").hidden = true;
  });
}

// --- Filters and status ---

const lastCounts = new Map();

/** Draws the tag filter: chosen tags first, then the most used. */
function renderTags() {
  const chosen = state.tags.map((name) => state.allTags.find((t) => t.name === name) ?? { name, count: 0 });
  const rest = state.allTags.filter((t) => !state.tags.includes(t.name));
  const shown = state.showAllTags ? rest : rest.slice(0, TOP_TAGS);
  const chip = (tag, on) =>
    h(
      "button",
      {
        type: "button",
        class: "g-chip",
        "data-tone": on && "accent",
        "aria-pressed": String(on),
        onclick: () => toggleTag(tag.name),
      },
      tag.name,
      h(
        "span",
        {
          class: on || !lastCounts.has(tag.name) || lastCounts.get(tag.name) === tag.count ? "mono" : "mono pop",
          "aria-hidden": "true",
        },
        on ? "×" : String(tag.count),
      ),
    );
  $("#tags").replaceChildren(
    h("div", { class: "taglist" }, ...chosen.map((t) => chip(t, true)), ...shown.map((t) => chip(t, false))),
    ...(rest.length > TOP_TAGS
      ? [
          h(
            "button",
            {
              type: "button",
              class: "g-button g-button-ghost g-button-small",
              "aria-expanded": String(state.showAllTags),
              onclick: toggleAllTags,
            },
            state.showAllTags ? "Show less" : `See all ${state.allTags.length} tags`,
          ),
        ]
      : []),
  );
  for (const tag of state.allTags) lastCounts.set(tag.name, tag.count);
  $("#tags").classList.toggle("open", state.showAllTags);
}

/** Expands or collapses the tag filter. */
function toggleAllTags() {
  const from = $(".taglist").offsetHeight;
  state.showAllTags = !state.showAllTags;
  renderTags();
  resize($(".taglist"), from);
  $("#tags > button")?.focus();
}

/**
 * Creates an empty state with one action.
 *
 * @param {string} title
 * @param {string} body
 * @param {string} label - Text of the button.
 * @param {() => void} action
 * @returns {HTMLElement}
 */
function empty(title, body, label, action) {
  const mark = h("div", { class: "g-empty-icon" }, icon("bookmark"));
  settle(mark);
  return h(
    "div",
    { class: "g-empty fade-in" },
    mark,
    h("h2", { class: "g-empty-title" }, title),
    h("p", { class: "g-empty-body" }, body),
    h("div", { class: "g-empty-actions" }, h("button", { type: "button", class: "g-button", onclick: action }, label)),
  );
}

/** Shows how many bookmarks match, or the empty state. */
function renderStatus() {
  const filtered = state.q || state.tags.length;
  statusLine.replaceChildren(
    ...(state.total
      ? [
          h("span", { class: "count" }, String(state.total)),
          ` ${state.archived ? "archived " : ""}${state.total === 1 ? "bookmark" : "bookmarks"}`,
        ]
      : []),
  );
  document.querySelector("main > .g-empty")?.remove();
  if (state.total) return;
  results.after(
    filtered
      ? empty("No matches", "Try another word or remove a tag.", "Clear filters", clearFilters)
      : state.archived
        ? empty(
            "Nothing archived",
            "Archive a bookmark to keep it out of the library without deleting it.",
            "Back to the library",
            toggleShelf,
          )
        : empty("Nothing saved yet", "Save your first link or bring what you have in mymind.", "Import", openSettings),
  );
}

/** Labels the button that switches between the library and the archive. */
function renderShelf() {
  $("#archive").replaceChildren(
    icon(state.archived ? "bookmark" : "archive"),
    state.archived ? "Back to the library" : "Archive",
  );
}

/** Switches between the library and the archive. The search stays; tags may not exist on the other side. */
function toggleShelf() {
  state.archived = !state.archived;
  state.tags = [];
  renderShelf();
  load(true);
  loadTags().catch(() => {});
}

/** Removes the search and every tag from the filter. */
function clearFilters() {
  state.q = "";
  state.tags = [];
  $("#search").value = "";
  renderTags();
  load(true);
}

/** Whether the end of the list is close enough to load the next page. */
const nearEnd = () => $("#sentinel").getBoundingClientRect().top < innerHeight + PRELOAD_PX;

/**
 * Loads the first page or the next one. An answer that arrives late is ignored.
 *
 * @param {boolean} [reset] - Start over from the first page.
 * @param {number} [arrivedId] - Bookmark just saved.
 */
async function load(reset = false, arrivedId) {
  if (!reset && (loading || state.loaded >= state.total)) return;
  const mine = ++run;
  loading = true;
  const params = searchParams();
  if (reset) history.replaceState(null, "", params.size ? `/?${params}` : "/");
  params.set("offset", String(reset ? 0 : state.loaded));
  let ok = false;
  try {
    const page = await api("GET", `/bookmarks?${params}`);
    if (mine !== run) return;
    const count = page.bookmarks.length;
    state.loaded = (reset ? 0 : state.loaded) + count;
    // An empty page ends the list even if the total changed meanwhile.
    state.total = count || reset ? page.total : state.loaded;
    renderStatus();
    if (reset) show(page.bookmarks, arrivedId);
    else {
      results.append(...page.bookmarks.map(card));
      layout();
    }
    ok = true;
  } catch (error) {
    if (mine === run) statusLine.textContent = error.message;
  } finally {
    if (mine === run) loading = false;
  }
  if (ok && nearEnd()) load();
}

/** Reloads the tags and their counts. */
async function loadTags() {
  state.allTags = (await api("GET", state.archived ? "/tags?archived=1" : "/tags")).tags;
  renderTags();
}

// --- Dialogs ---

/**
 * Opens a dialog that closes with Escape, a click outside or, on phones, a drag.
 *
 * @param {HTMLElement} content
 * @param {string} label - Accessible name.
 * @returns {any} The open dialog.
 */
function openDialog(content, label) {
  const dialog = h(
    "dialog",
    { class: "sheet", "aria-label": label },
    h(
      "button",
      {
        type: "button",
        class: "g-button g-button-ghost g-button-icon close",
        "aria-label": "Close",
        onclick: () => closeDialog(dialog),
      },
      icon("x"),
    ),
    content,
  );
  const handle = h("div", { class: "handle", "aria-hidden": "true" });
  dialog.prepend(handle);
  dragToClose(dialog, handle);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog(dialog);
  });
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("mousedown", (event) => {
    const box = dialog.getBoundingClientRect();
    const outside =
      event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === dialog && outside) closeDialog(dialog);
  });
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelectorAll(".g-segmented").forEach(slidingThumb);
  enterDialog(dialog);
  return dialog;
}

const popCount = () => {
  const count = $(".count");
  if (count) pop(count);
};

/**
 * Takes a bookmark out of view after archiving, restoring or deleting it.
 *
 * @param {Bookmark} bookmark
 * @param {"archived" | "restored" | "deleted"} action
 */
function leave(bookmark, action) {
  const old = cards().find((el) => el.dataset.id === String(bookmark.id));
  if (old) {
    state.loaded--;
    state.total--;
    renderStatus();
    popCount();
    dismiss(old);
    layout(true);
    if (nearEnd()) load();
  }
  toast({ archived: "Archived", restored: "Back in the library", deleted: "Deleted" }[action]);
  loadTags().catch(() => {});
}

/**
 * Opens the form to save or edit a bookmark, and reflects the result in the library.
 *
 * @param {{bookmark?: Bookmark}} options
 */
function openForm(options) {
  const dialog = openDialog(
    bookmarkForm({
      ...options,
      onDone: (bookmark, action) => {
        closeDialog(dialog);
        if (action === "saved")
          load(true, bookmark.id).then(() => {
            popCount();
            fetchCovers();
          });
        else if (action === "updated") replaceCard(bookmark);
        else {
          return leave(bookmark, action);
        }
        toast({ saved: "Saved", updated: "Changes saved" }[action]);
        loadTags().catch(() => {});
      },
    }),
    options.bookmark ? "Edit" : "Save link",
  );
  dialog.querySelector(options.bookmark ? "#tag-input" : "#f-url").focus();
}

/**
 * Builds the bookmarklet. It runs on the visited page and sends the title, the selection and the best image that page already shows.
 *
 * @returns {string} A `javascript:` URL tied to this address.
 */
function bookmarklet() {
  const code = `(()=>{const d=document,m=d.querySelector('meta[property="og:image"],meta[name="twitter:image"]'),i=[...d.images].filter(e=>e.naturalWidth>=300&&e.naturalHeight>=200).sort((a,b)=>b.width*b.height-a.width*a.height)[0],u=${JSON.stringify(location.origin)}+"/save#"+new URLSearchParams({url:location.href,title:d.title,text:String(getSelection()).slice(0,1000),image:m&&m.content||i&&i.currentSrc.slice(0,3000)||""});window.open(u,"bookymarky","width=480,height=700")||(location.href=u)})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

/**
 * Settings section for the theme and the accent color.
 *
 * @returns {HTMLElement}
 */
function appearance() {
  const { pref, accent } = window.georgTheme.get();
  const themes = { system: "System", light: "Light", dark: "Dark" };
  const accents = { purple: "Purple", fuchsia: "Fuchsia", green: "Green", blue: "Blue", orange: "Orange" };
  return h(
    "section",
    {},
    h("h3", {}, "Appearance"),
    h(
      "div",
      { class: "appearance" },
      h(
        "div",
        { class: "g-segmented", role: "radiogroup", "aria-label": "Theme" },
        Object.entries(themes).map(([value, name]) =>
          h(
            "label",
            { class: "g-segment" },
            h("input", {
              type: "radio",
              name: "theme",
              value,
              checked: value === pref,
              onchange: () => window.georgTheme.setTheme(value),
            }),
            name,
          ),
        ),
      ),
      h(
        "div",
        { class: "swatches", role: "radiogroup", "aria-label": "Accent color" },
        Object.entries(accents).map(([value, name]) =>
          h("input", {
            type: "radio",
            name: "accent",
            class: `swatch ${value}`,
            value,
            "aria-label": name,
            checked: value === accent,
            onchange: () => window.georgTheme.setAccent(value),
          }),
        ),
      ),
    ),
  );
}

/**
 * Settings section that reduces the number of tags, showing the result first. The ones that leave still work for searching.
 *
 * @returns {HTMLElement}
 */
function tagTidy() {
  let min = 3;
  const line = h("p", { role: "status" });
  const applyLabel = h("span");
  const apply = h("button", { type: "button", class: "g-button" }, applyLabel);
  const undo = h(
    "button",
    { type: "button", class: "g-button g-button-ghost", hidden: true },
    h("span", {}, "Restore hidden tags"),
  );
  async function preview() {
    const mine = min;
    const r = await api("GET", `/tags/tidy?min=${mine}`);
    if (mine !== min) return;
    line.textContent =
      r.after === r.before
        ? `You have ${r.before} tags. Nothing to reduce with this option.`
        : `${r.before} tags would become ${r.after}.` +
          (r.untagged ? ` ${r.untagged === 1 ? "1 link" : `${r.untagged} links`} would have no tags.` : "");
    applyLabel.textContent = `Reduce to ${r.after}`;
    apply.hidden = r.after === r.before;
    undo.hidden = !r.hidden;
  }
  const act = (button, method, body) => async () => {
    if (apply.ariaBusy === "true" || undo.ariaBusy === "true") return;
    busy(button, true);
    try {
      await api(method, "/tags/tidy", body?.());
      state.tags = [];
      await Promise.all([load(true), loadTags(), preview()]);
    } catch (error) {
      line.textContent = error.message;
    } finally {
      busy(button, false);
    }
  };
  apply.addEventListener(
    "click",
    act(apply, "POST", () => ({ min })),
  );
  undo.addEventListener("click", act(undo, "DELETE"));
  const show = () =>
    preview().catch((error) => {
      line.textContent = error.message;
    });
  show();
  return h(
    "section",
    {},
    h("h3", {}, "Tags"),
    h(
      "p",
      {},
      "Merges duplicates, like font and fonts, and keeps only the ones you use most. The rest are hidden, but you can still search by them.",
    ),
    h(
      "div",
      { class: "g-segmented", role: "radiogroup", "aria-label": "Minimum uses to keep a tag" },
      [2, 3, 5].map((value) =>
        h(
          "label",
          { class: "g-segment" },
          h("input", {
            type: "radio",
            name: "min",
            value: String(value),
            checked: value === min,
            onchange: () => {
              min = value;
              show();
            },
          }),
          `${value}+ uses`,
        ),
      ),
    ),
    line,
    h("div", { class: "buttons" }, apply, undo),
  );
}

/** Opens Settings. */
function openSettings() {
  const importStatus = h("p", { class: "g-hint", role: "status" });
  const file = h("input", {
    type: "file",
    accept: ".csv,.json,text/csv,application/json",
    "aria-label": "File to import",
  });
  file.addEventListener("change", async () => {
    const [chosen] = file.files;
    if (!chosen) return;
    importStatus.textContent = "Importing…";
    try {
      const r = await api("POST", "/import", await chosen.text());
      importStatus.textContent =
        `${r.imported} imported, ${r.duplicates} already saved.` +
        (r.skipped.length
          ? ` Skipped, no link: ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? "…" : ""}.`
          : "");
      load(true).then(fetchCovers);
      loadTags().catch(() => {});
    } catch (error) {
      importStatus.textContent = error.message;
    }
    file.value = "";
  });

  const coverStatus = h("p", { class: "g-hint", role: "status" });
  const retry = h(
    "button",
    {
      type: "button",
      class: "g-button",
      onclick: async () => {
        try {
          const { count } = await api("POST", "/covers/retry");
          coverStatus.textContent = count
            ? `Looking up ${count}. You can close Settings.`
            : "Every bookmark has a cover.";
          if (count) fetchCovers();
        } catch (error) {
          coverStatus.textContent = error.message;
        }
      },
    },
    "Retry missing covers",
  );

  const dragHint = h("p", { class: "g-hint", role: "status" });
  openDialog(
    h(
      "div",
      { class: "settings" },
      h("h2", {}, "Settings"),
      appearance(),
      h(
        "section",
        {},
        h("h3", {}, "Save from your browser"),
        h(
          "p",
          {},
          "Drag this button to your bookmarks bar. Click it on any page to open a window with suggested tags. There is also an extension for Chrome and other Chromium browsers, in the project's extension folder.",
        ),
        h(
          "a",
          {
            class: "g-button bookmarklet",
            href: bookmarklet(),
            onclick: (e) => {
              e.preventDefault();
              dragHint.textContent = "Drag it to your bookmarks bar.";
            },
          },
          icon("bookmark"),
          "Save to bookymarky",
        ),
        dragHint,
      ),
      h(
        "section",
        {},
        h("h3", {}, "Save from your phone"),
        h("p", {}, "Android: install the app and it will show up in the Share menu."),
        h(
          "p",
          {},
          "iPhone: create a Shortcut that receives URLs from the Share sheet, URL-encodes them and opens this address with the encoded URL at the end:",
        ),
        h("code", { class: "mono" }, `${location.origin}/save#url=`),
      ),
      h(
        "section",
        {},
        h("h3", {}, "Import"),
        h("p", {}, "Takes mymind's cards.csv or a bookymarky backup. Duplicates are skipped."),
        h("label", { class: "g-button g-file-button" }, "Choose file", file),
        importStatus,
      ),
      tagTidy(),
      h(
        "section",
        {},
        h("h3", {}, "Covers"),
        h("p", {}, "They are found automatically when you save or import."),
        retry,
        coverStatus,
      ),
      h(
        "div",
        { class: "buttons" },
        h("a", { class: "g-button", href: "/api/export", download: "" }, "Download backup"),
        h(
          "button",
          {
            type: "button",
            class: "g-button g-button-ghost",
            onclick: async () => {
              await api("POST", "/logout").catch(() => {});
              location.replace("/");
            },
          },
          "Sign out",
        ),
      ),
      about(),
    ),
    "Settings",
  );
}

// --- Start ---

/**
 * Switches between grid and list, and remembers the choice.
 *
 * @param {string} view - "grid" or "list".
 */
function setView(view) {
  state.view = view;
  localStorage.setItem("view", view);
  results.className = view;
  for (const el of cards()) {
    delete el.spot;
    for (const animation of el.getAnimations()) animation.cancel();
    el.style.translate = "";
  }
  layout().forEach(enterRow);
  if (nearEnd()) load();
}

$("#view").append(
  ...[
    ["grid", "Grid"],
    ["list", "List"],
  ].map(([value, name]) =>
    h(
      "label",
      { class: "g-segment" },
      h("input", {
        type: "radio",
        name: "view",
        value,
        "aria-label": name,
        checked: value === state.view,
        onchange: () => setView(value),
      }),
      icon(value),
    ),
  ),
);
slidingThumb($("#view"));
results.className = state.view;
$(".search").prepend(icon("search"));
$("#settings").append(icon("settings"));
$("#settings").addEventListener("click", openSettings);
$("#archive").addEventListener("click", toggleShelf);
renderShelf();
$("#add").addEventListener("click", () => openForm({}));
$("#sort").value = state.sort;
$("#sort").addEventListener("change", (event) => {
  state.sort = event.target.value;
  load(true);
});

let typing;
$("#search").value = state.q;
$("#search").addEventListener("input", (event) => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    state.q = event.target.value.trim();
    load(true);
  }, 180);
});
document.addEventListener("keydown", (event) => {
  const { key: pressed, metaKey, ctrlKey } = event;
  if (
    pressed === "/" &&
    !metaKey &&
    !ctrlKey &&
    !document.querySelector("dialog[open]") &&
    !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)
  ) {
    event.preventDefault();
    $("#search").focus();
  }
});

$("#app").hidden = false;
await load(true);
loadTags().catch(() => {});
fetchCovers();
document.fonts.ready.then(() => layout());
let lastWidth = results.clientWidth;
new ResizeObserver(() => {
  if (results.clientWidth === lastWidth) return;
  lastWidth = results.clientWidth;
  layout();
}).observe(results);
new IntersectionObserver(
  (entries) => {
    if (entries[0].isIntersecting) load();
  },
  { rootMargin: `${PRELOAD_PX}px` },
).observe($("#sentinel"));
registerWorker();
