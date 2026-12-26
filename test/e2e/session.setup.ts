import { expect, test } from "@playwright/test";
import { PASSWORD, SESSION_FILE } from "./settings";

// One sign-in for every test: the server allows ten attempts per minute.
test("sign in", async ({ request, baseURL }) => {
  const response = await request.post("/api/login", { data: { password: PASSWORD }, headers: { origin: baseURL! } });
  expect(response.ok()).toBe(true);
  await request.storageState({ path: SESSION_FILE });
});
