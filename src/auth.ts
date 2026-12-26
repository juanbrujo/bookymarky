/**
 * Sessions, sign-in method selection and CSRF protection.
 *
 * @module
 */

import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

type Ctx = Context<{ Bindings: Env }>;

const SESSION_DAYS = 90;
const MIN_PASSWORD = 12;
const MIN_SECRET = 32;
const encoder = new TextEncoder();

/**
 * Reads the emails that may sign in from `ALLOWED_EMAILS`.
 *
 * @returns Lowercase addresses, sorted so their order never changes a session signature.
 */
export const allowedEmails = (env: Env) =>
  (env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
    .sort();

/**
 * Which sign-in is active. Once Google is set up the password stops working: a single way in.
 *
 * @param env - Worker bindings and secrets.
 * @returns The active method, or `null` when nothing is configured well enough to be safe.
 */
export function loginMethod(env: Env): "google" | "password" | null {
  if ((env.SESSION_SECRET ?? "").length < MIN_SECRET) return null;
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && allowedEmails(env).length) return "google";
  return (env.APP_PASSWORD ?? "").length >= MIN_PASSWORD ? "password" : null;
}

/**
 * Compares hashes, so response time leaks neither length nor content.
 *
 * @param a - Value received from the client.
 * @param b - Value to compare it with.
 * @returns Whether both are the same.
 */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(x, y);
}

/**
 * Who may sign in is part of the signature: changing the password or the emails ends every session.
 *
 * @param env - Worker bindings and secrets.
 * @param expires - Expiry in epoch milliseconds, as stored in the cookie.
 * @returns The HMAC-SHA-256 signature in hexadecimal.
 */
async function sign(env: Env, expires: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const access =
    loginMethod(env) === "google" ? `google\n${env.GOOGLE_CLIENT_ID}\n${allowedEmails(env)}` : env.APP_PASSWORD;
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${expires}\n${access}`));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Tells whether the request arrived over HTTPS. */
export const isHttps = (c: Ctx) => new URL(c.req.url).protocol === "https:";
// The __Host- prefix requires HTTPS; localhost uses a plain name.
const cookieName = (c: Ctx) => (isHttps(c) ? "__Host-bm_session" : "bm_session");

/**
 * Sets a signed session cookie that lasts {@link SESSION_DAYS} days.
 *
 * @param c - Request context.
 */
export async function startSession(c: Ctx): Promise<void> {
  const maxAge = SESSION_DAYS * 86400;
  const expires = String(Date.now() + maxAge * 1000);
  setCookie(c, cookieName(c), `${expires}.${await sign(c.env, expires)}`, {
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Lax",
    path: "/",
    maxAge,
  });
}

/** Deletes the session cookie of this browser. */
export const endSession = (c: Ctx) => {
  deleteCookie(c, cookieName(c), { path: "/", secure: isHttps(c) });
};

/**
 * Checks the signature and the expiry of the session cookie.
 *
 * @param c - Request context.
 * @returns Whether the request carries a valid session.
 */
export async function hasSession(c: Ctx): Promise<boolean> {
  const [expires, mac] = (getCookie(c, cookieName(c)) ?? "").split(".");
  if (!expires || !mac || !/^\d+$/.test(expires) || Number(expires) < Date.now()) return false;
  return safeEqual(mac, await sign(c.env, expires));
}

/** Middleware that answers 401 unless the request has a valid session. */
export const requireSession: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (!loginMethod(c.env) || !(await hasSession(c))) return c.json({ error: "Sign in first" }, 401);
  await next();
};

/** Moves plain HTTP to HTTPS, so a session never travels unencrypted. Only this computer may skip it. */
export const requireHttps: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const url = new URL(c.req.url);
  if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    url.protocol = "https:";
    return c.redirect(url.href, 308);
  }
  await next();
};

/** CSRF protection: every write must come from the app itself. */
export const sameOrigin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("origin") !== new URL(c.req.url).origin) {
    return c.json({ error: "Origin not allowed" }, 403);
  }
  await next();
};
