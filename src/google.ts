import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { allowedEmails, isHttps, safeEqual } from "./auth";

/**
 * Sign in with Google: OpenID Connect authorization code flow with PKCE, state and nonce.
 * https://developers.google.com/identity/openid-connect/openid-connect
 */
type Ctx = Context<{ Bindings: Env }>;

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const FLOW_SECONDS = 600;
const TOKEN_TIMEOUT_MS = 10_000;

/** Outcome of a sign-in attempt. `back` is the screen to return to. */
export type LoginResult = { ok: true; back: string } | { ok: false; back: string; reason: "denied" | "failed" };

const cookieName = (c: Ctx) => (isHttps(c) ? "__Host-bm_oauth" : "bm_oauth");
/** Address registered in Google Cloud. It must match exactly. */
const redirectUri = (c: Ctx) => `${new URL(c.req.url).origin}/api/auth/google/callback`;

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
/** Creates 256 random bits, encoded for URLs. */
const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/**
 * Only returns to the app's own screens, never to another address (open redirect).
 *
 * @param input - Path and query requested by the browser.
 * @returns A path inside the app, `/` by default.
 */
export function safeBack(input: string | undefined): string {
  if (!input || !/^\/(save)?(\?|$)/.test(input)) return "/";
  const url = new URL(input, "https://app.invalid");
  url.searchParams.delete("login");
  return url.pathname + url.search;
}

/**
 * Starts the flow: stores its secrets in a short-lived cookie and redirects to Google.
 *
 * @param c - Request context. The `back` query parameter says where to return.
 * @returns The redirect to Google's consent screen.
 */
export async function googleRedirect(c: Ctx): Promise<Response> {
  const [state, nonce, verifier] = [randomToken(), randomToken(), randomToken()];
  const back = safeBack(c.req.query("back"));
  // Only the browser that started can finish: the state is compared with this cookie.
  setCookie(c, cookieName(c), JSON.stringify({ state, nonce, verifier, back }), {
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Lax",
    path: "/",
    maxAge: FLOW_SECONDS,
  });
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(c),
    response_type: "code",
    scope: "openid email",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return c.redirect(`${AUTHORIZE_URL}?${params}`);
}

/**
 * Parses the flow cookie.
 *
 * @param raw - Cookie value.
 * @returns The flow's data, or `null` if it is missing or malformed.
 */
function readFlow(raw: string | undefined) {
  try {
    const flow = JSON.parse(raw ?? "") as Record<string, unknown>;
    const { state, nonce, verifier, back } = flow;
    if ([state, nonce, verifier, back].some((v) => typeof v !== "string" || !v)) return null;
    return { state, nonce, verifier, back } as { state: string; nonce: string; verifier: string; back: string };
  } catch {
    return null;
  }
}

/**
 * The token comes straight from Google over HTTPS, so checking its claims is enough (OpenID Connect Core 3.1.3.7).
 *
 * @param idToken - The `id_token` from the token endpoint.
 * @returns The decoded claims, still to be validated by the caller.
 * @throws If the token is malformed.
 */
function readClaims(idToken: unknown): Record<string, unknown> {
  const payload = String(idToken).split(".")[1] ?? "";
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

/**
 * Finishes the flow: checks the state, exchanges the code and validates the identity.
 *
 * @param c - Request context of the callback.
 * @returns Whether the person may enter. The caller starts the session.
 */
export async function googleCallback(c: Ctx): Promise<LoginResult> {
  const flow = readFlow(getCookie(c, cookieName(c)));
  deleteCookie(c, cookieName(c), { path: "/", secure: isHttps(c) });
  const back = safeBack(flow?.back);
  const failed = (step: string): LoginResult => {
    console.warn(JSON.stringify({ message: "google login failed", step }));
    return { ok: false, back, reason: "failed" };
  };

  const { state, code, error } = c.req.query();
  if (!flow || !state || !(await safeEqual(state, flow.state))) return failed("state");
  if (error || !code) return failed(error === "access_denied" ? "cancelled" : "authorize");

  let claims: Record<string, unknown>;
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      body: new URLSearchParams({
        code,
        client_id: c.env.GOOGLE_CLIENT_ID,
        client_secret: c.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri(c),
        grant_type: "authorization_code",
        code_verifier: flow.verifier,
      }),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return failed(`token ${res.status}`);
    }
    claims = readClaims((await res.json<{ id_token?: unknown }>()).id_token);
  } catch {
    return failed("token");
  }

  const valid =
    ISSUERS.includes(String(claims.iss)) &&
    claims.aud === c.env.GOOGLE_CLIENT_ID &&
    Number(claims.exp) * 1000 > Date.now() &&
    claims.nonce === flow.nonce;
  if (!valid) return failed("claims");
  if (claims.email_verified !== true || !allowedEmails(c.env).includes(String(claims.email).toLowerCase())) {
    return { ok: false, back, reason: "denied" };
  }
  return { ok: true, back };
}
