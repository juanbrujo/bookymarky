import { expect, type Page, test } from "@playwright/test";
import { VERSION } from "../../public/app/version.js";
import { PASSWORD } from "./settings";

const LIBRARY = [
  "url,title,tags,created",
  'https://alpha.invalid/,Alpha fonts,"font,css",2026-01-03T00:00:00Z',
  'https://beta.invalid/,Beta recipes,"cooking",2026-01-02T00:00:00Z',
  'https://gamma.invalid/,Gamma styles,"css",2026-01-01T00:00:00Z',
].join("\n");

const titles = (page: Page) => page.locator("#results .card:not([inert]) .title").allTextContents();
const cardOf = (page: Page, title: string) => page.locator("#results .card:not([inert])", { hasText: title });

test.beforeEach(async ({ page, baseURL }) => {
  const api = page.request;
  const headers = { origin: baseURL! };
  const { bookmarks } = await (await api.get("/api/export")).json();
  for (const { id } of bookmarks) await api.delete(`/api/bookmarks/${id}`, { headers });
  await api.post("/api/import", { data: LIBRARY, headers: { ...headers, "content-type": "text/plain" } });
});

test("asks for the password and explains a wrong one", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/");
  await expect(page.getByText(`v${VERSION}`)).toBeVisible();
  await expect(page.getByRole("link", { name: "Source on GitHub" })).toBeVisible();
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Wrong password");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("#status")).toHaveText("3 bookmarks");
});

test("lists the newest first, searches and filters by tag", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect.poll(() => titles(page)).toEqual(["Alpha fonts", "Beta recipes", "Gamma styles"]);
  await page.getByRole("searchbox").fill("recip");
  await expect.poll(() => titles(page)).toEqual(["Beta recipes"]);
  await page.getByRole("searchbox").fill("");
  await page.locator("#tags").getByRole("button", { name: "css" }).click();
  await expect.poll(() => titles(page)).toEqual(["Alpha fonts", "Gamma styles"]);
  expect(errors).toEqual([]);
});

test("saves a pasted link, recognizes it later and deletes it after a hold", async ({ page }) => {
  await page.goto("/");
  const link = page.getByLabel("Link", { exact: true });
  const add = page.locator("#add");

  await add.click();
  await link.fill("delta.invalid/css");
  await page.getByLabel("Title").fill("Delta notes");
  await page.getByLabel("Tags").fill("new tag,");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => titles(page)).toContain("Delta notes");
  await expect(page.locator("#status")).toHaveText("4 bookmarks");

  await add.click();
  await link.fill("https://delta.invalid/css");
  await page.getByLabel("Title").focus();
  await expect(page.getByRole("heading", { name: "You already saved this" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove new-tag" })).toBeVisible();

  const hold = page.getByRole("button", { name: "Hold to delete", exact: true });
  await hold.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await hold.click({ delay: 1200 });
  await expect(page.locator("#status")).toHaveText("3 bookmarks");
});

test("archives, restores and deletes a bookmark", async ({ page, isMobile }) => {
  /** On a phone these actions are in the form; with a mouse, on the card itself. */
  const action = async (name: string, onCard: string) => {
    await cardOf(page, "Beta recipes").hover();
    if (!isMobile) return page.getByRole("button", { name: `${onCard} Beta recipes` });
    await page.getByRole("button", { name: "Edit Beta recipes" }).click();
    return page.getByRole("dialog").getByRole("button", { name, exact: true });
  };
  await page.goto("/");
  await (await action("Archive", "Archive")).click();
  await expect.poll(() => titles(page)).toEqual(["Alpha fonts", "Gamma styles"]);

  await page.locator("#archive").click();
  await expect(page.locator("#status")).toHaveText("1 archived bookmark");
  await (await action("Restore", "Restore")).click();
  await expect(page.getByText("Nothing archived")).toBeVisible();
  await page.locator("#archive").click();
  await expect(page.locator("#status")).toHaveText("3 bookmarks");

  const remove = await action("Hold to delete", "Hold to delete");
  await remove.click();
  await expect(page.locator("#status")).toHaveText("3 bookmarks");
  await remove.click({ delay: 1200 });
  await expect.poll(() => titles(page)).toEqual(["Alpha fonts", "Gamma styles"]);
});

test("copies a link from the card", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "On a phone only Edit stays on the card");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await cardOf(page, "Beta recipes").hover();
  await page.getByRole("button", { name: "Copy link of Beta recipes" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("https://beta.invalid/");
});

test("keeps the note folded until it is needed", async ({ page }) => {
  const edit = async () => {
    await cardOf(page, "Beta recipes").hover();
    await page.getByRole("button", { name: "Edit Beta recipes" }).click();
  };
  const note = page.getByRole("textbox", { name: "Note" });
  await page.goto("/");
  await edit();
  await expect(note).toBeHidden();
  await page.locator("summary", { hasText: "Note" }).click();
  await expect(note).toBeFocused();
  await note.fill("For Sundays");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await edit();
  await expect(note).toHaveValue("For Sundays");
  await expect(note).toBeVisible();
});

test("the save window takes the link from the fragment and removes it from the address", async ({ page }) => {
  await page.goto(`/save#${new URLSearchParams({ url: "https://epsilon.invalid/", title: "Epsilon" })}`);
  await expect(page.getByLabel("Link", { exact: true })).toHaveValue("https://epsilon.invalid/");
  await expect(page).toHaveURL("/save");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
});

test("Settings opens without the page scrolling sideways", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("tags would become")).toBeVisible();
  await expect(page.getByText(`v${VERSION}`)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
