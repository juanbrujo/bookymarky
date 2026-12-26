/**
 * Options page: the address of the person's bookymarky.
 *
 * @module
 */

import { cleanServer, getServer, setServer } from "./settings.js";

/** @type {HTMLInputElement} */
const input = document.querySelector("#server");
/** @type {HTMLElement} */
const status = document.querySelector("#status");

input.value = await getServer();
document.querySelector("#form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const server = cleanServer(input.value);
  if (!server) {
    status.dataset.tone = "danger";
    status.textContent = "Use an https:// address. Only localhost can go unencrypted.";
    return;
  }
  await setServer(server);
  input.value = server;
  delete status.dataset.tone;
  status.textContent = "Done. Links will be saved to this address.";
});
