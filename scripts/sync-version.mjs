/**
 * Copies the version of package.json to the extension and the app. It runs inside `npm version`.
 * Usage: node scripts/sync-version.mjs [--check]. With --check it only fails when they differ.
 */
import { readFile, writeFile } from "node:fs/promises";

const { version } = JSON.parse(await readFile("package.json", "utf8"));
/** Files that carry the version, and the text around it. */
const TARGETS = [
  ["extension/manifest.json", /("version": ")([^"]+)/],
  ["public/app/version.js", /(VERSION = ")([^"]+)/],
];

for (const [file, pattern] of TARGETS) {
  const text = await readFile(file, "utf8");
  const current = text.match(pattern)?.[2];
  if (!current) throw new Error(`${file} has no version`);
  if (current === version) continue;
  if (process.argv.includes("--check")) {
    console.error(`${file} is ${current} and package.json is ${version}. Run: node scripts/sync-version.mjs`);
    process.exitCode = 1;
  } else {
    await writeFile(file, text.replace(pattern, `$1${version}`));
    console.log(`${file} ${version}`);
  }
}
