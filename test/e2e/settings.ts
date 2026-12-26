/** Value of APP_PASSWORD in settings.env.example. */
export const PASSWORD = "browser-tests-only";
/** Each port has its own database and session, so two runs can go in parallel. */
export const PORT = Number(process.env.E2E_PORT ?? 8791);
/** Where the session is kept between tests. */
export const SESSION_FILE = `.wrangler/e2e-${PORT}-session.json`;
