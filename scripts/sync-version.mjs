/**
 * Keeps the extension's version equal to package.json. It runs inside `npm version`.
 * Usage: node scripts/sync-version.mjs [--check]. With --check it only fails when they differ.
 */
import { readFile, writeFile } from "node:fs/promises";

const MANIFEST = "extension/manifest.json";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const manifest = await readFile(MANIFEST, "utf8");
const current = JSON.parse(manifest).version;

if (process.argv.includes("--check")) {
  if (current !== version) {
    console.error(`${MANIFEST} is ${current} and package.json is ${version}. Run: node scripts/sync-version.mjs`);
    process.exit(1);
  }
} else {
  await writeFile(MANIFEST, manifest.replace(`"version": "${current}"`, `"version": "${version}"`));
  console.log(`${MANIFEST} ${version}`);
}
