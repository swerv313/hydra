import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createLogin, validateCallback, REDIRECT } from "./oauth.ts";
import { parseButlerListener, authenticationAccepted } from "./protocol.ts";
test("OAuth creates distinct states and PKCE verifiers", () => {
  const a = createLogin("test-client", 100);
  const b = createLogin("test-client", 100);
  assert.notEqual(a.pending.state, b.pending.state);
  assert.notEqual(a.pending.verifier, b.pending.verifier);
  const url = new URL(a.url);
  assert.equal(url.origin, "https://itch.io");
  assert.equal(url.searchParams.get("scope"), "profile:me profile:owned game:view:uploads");
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(a.pending.verifier).digest("base64url"));
  const callback = REDIRECT + "?code=fixture&state=" + a.pending.state;
  assert.equal(validateCallback(callback, a.pending, 101).code, "fixture");
  assert.throws(() => validateCallback(callback, b.pending, 101));
  assert.throws(() => validateCallback(callback, a.pending, a.pending.expires));
  assert.throws(() => validateCallback(callback + "&code=duplicate", a.pending, 101));
});
test("Butler handshake restricts listener to loopback", () => {
  const message = { type: "butlerd/listen-notification", tcp: { address: "127.0.0.1:12345" }, secret: "fixture" };
  assert.equal(parseButlerListener(JSON.stringify(message))?.port, 12345);
  assert.throws(() => parseButlerListener(JSON.stringify({ ...message, tcp: { address: "192.0.2.1:12345" } })));
  assert.equal(authenticationAccepted('{"id":1,"result":{"ok":true}}'), true);
  assert.equal(authenticationAccepted('{"id":1,"result":{"ok":false}}'), false);
});

test("Beta OAuth uses only the dedicated registered callback",()=>{
  assert.equal(REDIRECT,"hydracustombeta://itch-oauth-callback");
  const attempt=createLogin("fixture-client",100);
  assert.equal(new URL(attempt.url).searchParams.get("redirect_uri"),REDIRECT);
  const query="?code=fixture&state="+attempt.pending.state;
  const result=validateCallback(REDIRECT+query,attempt.pending,101);
  assert.equal(result.redirectUri,REDIRECT);
  assert.equal(result.clientId,"fixture-client");
  assert.throws(()=>validateCallback("hydracustom://itch-oauth-callback"+query,attempt.pending,101));
  assert.throws(()=>validateCallback("hydracustombeta://other"+query,attempt.pending,101));
});
