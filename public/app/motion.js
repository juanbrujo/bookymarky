/**
 * The app's motion. Values and principles come from georg-ds (docs/motion.md):
 * springs for things that move, EASE_OUT for things that appear, and leaving is faster than arriving.
 */
import { animate, DURATION, EASE_OUT, GESTURE, isSwipe, SPRING, spring } from "/ds/motion.js";

export { SPRING };

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia("(max-width: 480px)");
/** Styles that only exist during the animation. The rest (translate, width) stay when it ends. */
const TEMPORARY = ["opacity", "transform", "height"];
/** Browsers pause animations in hidden tabs: nobody should be left waiting for them. */
const LIMIT_MS = 1500;

/**
 * Animates an element. A new animation starts from where the previous one was.
 * With reduced motion only the opacity change remains; everything else jumps to its final state.
 *
 * @param {any} el
 * @param {Record<string, any>} keyframes - Styles to animate, by name.
 * @param {any} options - Motion transition: a spring from georg-ds, or a duration and an ease.
 * @returns {Promise<void>} Resolves when it ends, or after {@link LIMIT_MS} at most.
 */
export function play(el, keyframes, { type, ...options }) {
  const still = reduced.matches || document.hidden;
  const moving = {};
  for (const [name, frames] of Object.entries(keyframes)) {
    if (!still || (name === "opacity" && !document.hidden)) moving[name] = frames;
    else if (!TEMPORARY.includes(name)) el.style[name] = Array.isArray(frames) ? frames.at(-1) : frames;
  }
  if (!Object.keys(moving).length) return Promise.resolve();
  // Each style is owned by one animation, the latest. Only that one cleans it up.
  el.motionOwners ??= {};
  const owners = el.motionOwners;
  const token = {};
  for (const name of Object.keys(moving)) owners[name] = token;
  const { finished } = animate(el, moving, type === "spring" ? { ...options, type: spring } : options);
  return Promise.race([finished, new Promise((resolve) => setTimeout(resolve, LIMIT_MS))])
    .catch(() => {})
    .then(() => {
      for (const name of TEMPORARY) if (owners[name] === token) el.style[name] = "";
    });
}

const exit = { duration: DURATION.exit, ease: EASE_OUT };

/**
 * Arriving cards: staggered, and from the twelfth on all together.
 *
 * @param {HTMLElement} el
 * @param {number} i - Position among the ones arriving.
 */
export const enterRow = (el, i) =>
  play(
    el,
    { opacity: [0, 1], transform: ["translateY(4px)", "translateY(0px)"] },
    { duration: 0.28, ease: EASE_OUT, delay: Math.min(i, 11) * 0.018 },
  );

/**
 * A card that leaves: slides to the left as it fades.
 *
 * @param {HTMLElement} el
 */
export const leaveRow = (el) =>
  play(
    el,
    { opacity: [1, 0], transform: ["translateX(0px)", "translateX(-16px)"] },
    { duration: 0.22, ease: EASE_OUT },
  );

/**
 * A new bookmark: it drops into place under an accent wash that fades out.
 *
 * @param {HTMLElement} el
 */
export function arrive(el) {
  const wash = document.createElement("span");
  wash.className = "wash";
  el.append(wash);
  play(
    el,
    { opacity: [0, 1], transform: ["translateY(-10px)", "translateY(0px)"] },
    { duration: 0.52, ease: EASE_OUT },
  );
  play(wash, { opacity: [1, 0] }, { duration: 1.8, ease: EASE_OUT }).then(() => wash.remove());
}

/**
 * A tag that arrives.
 *
 * @param {HTMLElement} el
 */
export const enterChip = (el, i = 0) =>
  play(
    el,
    { opacity: [0, 1], transform: ["scale(0.8)", "scale(1)"] },
    { ...SPRING.chip, delay: Math.min(i, 11) * 0.018 },
  );
/**
 * A tag that leaves. Removes the element at the end.
 *
 * @param {HTMLElement} el
 */
export const leaveChip = (el) =>
  play(el, { opacity: [1, 0], transform: ["scale(1)", "scale(0.8)"] }, exit).then(() => el.remove());

/**
 * Something could not be done. The error text explains it; this only draws attention.
 *
 * @param {HTMLElement} el
 */
export const shake = (el) =>
  play(el, { transform: [0, -6, 6, -4, 4, 0].map((x) => `translateX(${x}px)`) }, { duration: 0.36, ease: EASE_OUT });

/**
 * Settles the icon of an empty state or a confirmation.
 *
 * @param {HTMLElement} el
 */
export const settle = (el) =>
  play(el, { opacity: [0, 1], transform: ["scale(0.8) rotate(-8deg)", "scale(1) rotate(0deg)"] }, SPRING.playful);

/**
 * Animates a height that has just changed.
 *
 * @param {HTMLElement} el
 * @param {number} from - Previous height, in pixels.
 */
export function resize(el, from) {
  const to = el.offsetHeight;
  if (from !== to) play(el, { height: [`${from}px`, `${to}px`] }, { duration: 0.24, ease: EASE_OUT });
}

/**
 * Replays the bounce of a number that changed.
 *
 * @param {HTMLElement} el
 */
export function pop(el) {
  el.classList.remove("pop");
  void el.offsetWidth;
  el.classList.add("pop");
}

/**
 * Adds a thumb that slides between the options of a segmented control.
 *
 * @param {HTMLElement} group
 * @returns {HTMLElement} The same control.
 */
export function slidingThumb(group) {
  const thumb = document.createElement("span");
  thumb.className = "thumb";
  group.prepend(thumb);
  const place = (moving) => {
    const chosen = group.querySelector("input:checked")?.parentElement;
    if (!chosen?.offsetWidth) return;
    const to = { translate: `${chosen.offsetLeft}px 0px`, width: `${chosen.offsetWidth}px` };
    if (!moving) return Object.assign(thumb.style, to);
    play(thumb, to, SPRING.overlay);
    const glyph = chosen.querySelector("svg");
    if (glyph) play(glyph, { transform: ["rotate(-12deg)", "rotate(0deg)"] }, SPRING.overlay);
  };
  group.addEventListener("change", () => place(true));
  let width = 0;
  new ResizeObserver(() => {
    if (group.offsetWidth === width) return;
    width = group.offsetWidth;
    place(false);
  }).observe(group);
  return group;
}

/**
 * Swaps a button's label for the spinner without changing its size.
 *
 * @param {HTMLElement} button
 * @param {boolean} on
 */
export function busy(button, on) {
  if (on && !button.querySelector(".g-spinner")) {
    const spinner = document.createElement("span");
    spinner.className = "g-spinner";
    spinner.setAttribute("aria-hidden", "true");
    button.append(spinner);
    void spinner.offsetWidth;
  }
  button.setAttribute("aria-busy", String(on));
}

// --- Dialogs ---

/**
 * Whether the dialog is shown as a sheet that rises from the bottom.
 *
 * @param {HTMLElement} dialog
 */
const isSheet = (dialog) => phone.matches && dialog.classList.contains("sheet");

/**
 * Animates the entrance of a dialog that was just opened.
 *
 * @param {HTMLDialogElement} dialog
 */
export function enterDialog(dialog) {
  if (isSheet(dialog))
    play(
      dialog,
      { opacity: [0, 1], transform: ["translateY(100%)", "translateY(0%)"] },
      { ...SPRING.sheet, opacity: { duration: DURATION.hover } },
    );
  else
    play(
      dialog,
      { opacity: [0, 1], transform: ["translateY(-8px) scale(0.98)", "translateY(0px) scale(1)"] },
      SPRING.sheet,
    );
}

/**
 * Animates the exit, then closes. Calling it twice repeats nothing.
 *
 * @param {HTMLDialogElement} dialog
 */
export async function closeDialog(dialog) {
  if (dialog.classList.contains("leaving")) return;
  dialog.classList.add("leaving");
  const from = dialog.style.transform || "translateY(0px)";
  await (isSheet(dialog)
    ? play(
        dialog,
        { opacity: [1, 0], transform: [from, "translateY(100%)"] },
        { duration: DURATION.appear, ease: EASE_OUT },
      )
    : play(dialog, { opacity: [1, 0] }, { duration: 0.16, ease: EASE_OUT }));
  dialog.close();
}

/**
 * On phones, dragging the handle down closes the dialog.
 *
 * @param {HTMLDialogElement} dialog
 * @param {HTMLElement} handle
 */
export function dragToClose(dialog, handle) {
  let start = null;
  handle.addEventListener("pointerdown", (event) => {
    start = { y: event.clientY, lastY: event.clientY, lastAt: event.timeStamp, speed: 0 };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!start) return;
    const elapsed = event.timeStamp - start.lastAt;
    if (elapsed > 0) start.speed = ((event.clientY - start.lastY) / elapsed) * 1000;
    start.lastY = event.clientY;
    start.lastAt = event.timeStamp;
    dialog.style.transform = `translateY(${Math.max(0, event.clientY - start.y) * GESTURE.sheetElastic}px)`;
  });
  const release = (event) => {
    if (!start) return;
    const offset = event.clientY - start.y;
    const close = event.type === "pointerup" && isSwipe(offset, start.speed);
    start = null;
    if (close) closeDialog(dialog);
    else if (dialog.style.transform)
      play(dialog, { transform: [dialog.style.transform, "translateY(0px)"] }, SPRING.sheet);
  };
  handle.addEventListener("pointerup", release);
  handle.addEventListener("pointercancel", release);
}
