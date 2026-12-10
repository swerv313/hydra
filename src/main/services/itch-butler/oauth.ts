import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const REDIRECT = "hydracustombeta://itch-oauth-callback";
// Public OAuth application ID, NOT an API key or secret.
export const CLIENT_ID = "50b30b55fddf9e967513bfcac488c686";

export function createLogin(clientId: string, now = Date.now()) {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(clientId)) throw new Error("OAuth application not configured");
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const url = new URL("https://itch.io/user/oauth");
  url.search = new URLSearchParams({ client_id: clientId, scope: "profile:me profile:owned game:view:uploads", redirect_uri: REDIRECT,
    response_type: "code", state, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
  return { url: url.toString(), pending: { clientId, verifier, state, expires: now + 600000 } };
}

export type PendingLogin = ReturnType<typeof createLogin>["pending"];

export function validateCallback(uri: string, pending: PendingLogin, now = Date.now()) {
  if (uri.length > 16384) throw new Error("Invalid callback");
  const url = new URL(uri);
  if (url.protocol !== "hydracustombeta:" || url.host !== "itch-oauth-callback" ||
    !["", "/"].includes(url.pathname) || url.username || url.password || url.hash || now >= pending.expires) throw new Error("Invalid callback");
  const states = url.searchParams.getAll("state");
  const actual = Buffer.from(states[0] ?? "");
  const expected = Buffer.from(pending.state);
  if (states.length !== 1 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("Invalid state");
  const codes = url.searchParams.getAll("code");
  if (url.searchParams.has("error") || codes.length !== 1 || !codes[0] || codes[0].length > 8192) throw new Error("Invalid code");
  return { code: codes[0], codeVerifier: pending.verifier, clientId: pending.clientId, redirectUri: REDIRECT };
}
