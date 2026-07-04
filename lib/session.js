/**
 * Minimal signed-cookie session helper, shared by:
 *  - Next.js API routes (src/app/api/auth/*)   -> issue/clear the cookie
 *  - the custom WebSocket server (server.js)   -> verify the cookie on upgrade
 *
 * Plain CommonJS (not TypeScript) so both the Next.js app (via allowJs)
 * and the plain-Node custom server can `require`/`import` the same file
 * without a build step.
 *
 * This is intentionally simple (HMAC-signed JSON payload, no external
 * deps). It is enough to gate access to the terminal WebSocket behind a
 * password for a single-tenant prototype. See ARCHITECTURE.md /
 * README.md "Security limitations" before using this for multi-user or
 * public-facing deployments.
 */

const crypto = require("crypto");

const COOKIE_NAME = "terminal_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error(
      "SESSION_SECRET is not set (or too short). Set a random 32+ char " +
        "string in your environment (.env / .env.local) before starting the server."
    );
  }
  return secret;
}

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function sign(payloadB64) {
  return crypto
    .createHmac("sha256", getSecret())
    .update(payloadB64)
    .digest("base64url");
}

/** Create a signed session token string: base64url(payload).signature */
function createSessionToken(data = {}) {
  const payload = JSON.stringify({ ...data, exp: Date.now() + SESSION_TTL_MS });
  const payloadB64 = base64url(payload);
  const signature = sign(payloadB64);
  return `${payloadB64}.${signature}`;
}

/** Verify a session token string. Returns the decoded payload or null. */
function verifySessionToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payloadB64, signature] = token.split(".");
  if (!payloadB64 || !signature) return null;

  let expected;
  try {
    expected = sign(payloadB64);
  } catch {
    return null;
  }

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!payload.exp || Date.now() > payload.exp) return null;
  return payload;
}

/** Parse a `Cookie` header string into a plain object. */
function parseCookies(cookieHeader = "") {
  const out = {};
  cookieHeader.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  });
  return out;
}

/** Check whether a raw `Cookie` header represents a valid, live session. */
function isAuthenticated(cookieHeader) {
  const cookies = parseCookies(cookieHeader || "");
  const token = cookies[COOKIE_NAME];
  return verifySessionToken(token) !== null;
}

/** Constant-time password comparison against TERMINAL_PASSWORD. */
function checkPassword(candidate) {
  const expected = process.env.TERMINAL_PASSWORD;
  if (!expected) {
    throw new Error("TERMINAL_PASSWORD is not set in the environment.");
  }
  const a = Buffer.from(String(candidate || ""));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_MS,
  createSessionToken,
  verifySessionToken,
  parseCookies,
  isAuthenticated,
  checkPassword,
};
