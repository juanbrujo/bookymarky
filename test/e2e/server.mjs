/**
 * Starts a local Worker for the browser tests: its own empty database and its own settings,
 * so it never touches the library or the secrets used in development.
 */
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

const [port = "8791"] = process.argv.slice(2);
const STATE = `.wrangler/e2e-${port}`;
const WRANGLER = "node_modules/wrangler/bin/wrangler.js";
const ENV_FILE = "test/e2e/settings.env.example";

rmSync(STATE, { recursive: true, force: true });
const migrate = spawnSync(
  process.execPath,
  [WRANGLER, "d1", "migrations", "apply", "DB", "--local", "--persist-to", STATE],
  { stdio: "inherit", env: { ...process.env, CI: "1" } },
);
if (migrate.status) process.exit(migrate.status);

const server = spawn(
  process.execPath,
  [
    WRANGLER,
    "dev",
    "--local",
    "--port",
    port,
    "--inspector-port",
    String(Number(port) + 1000),
    "--persist-to",
    STATE,
    "--env-file",
    ENV_FILE,
  ],
  { stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
