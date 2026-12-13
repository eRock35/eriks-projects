// End to end: the real app, the SDK's MCP client over Streamable HTTP, the
// full OAuth flow (discovery, DCR / CIMD, PKCE, emailed sign-in code via a
// local SMTP server, consent, code exchange, refresh rotation) and the tools
// against fake Lab apps.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Browser, CIMD_URL, OWNER, startHarness, TestOAuthProvider, type Harness } from "./helpers/harness.js";
import { codeFromText } from "./helpers/fake-smtp.js";
import { CODE_SUBJECT } from "../src/oauth/mailer.js";
import { TRIP_TOKEN } from "./helpers/fake-apps.js";
import { TOOL_NAMES } from "../src/mcp.js";
import { issueAccessToken, loadSigningKey } from "../src/oauth/tokens.js";
import { pkceChallenge, randomToken } from "../src/oauth/crypto.js";

const LOOPBACK = "http://localhost:5555/callback";

async function connect(h: Harness, provider: TestOAuthProvider): Promise<Client> {
  const first = new Client({ name: "e2e", version: "1.0.0" });
  await assert.rejects(
    first.connect(new StreamableHTTPClientTransport(new URL(h.mcpUrl), { authProvider: provider })),
    UnauthorizedError,
  );
  assert.ok(provider.authorizationUrl, "client was sent to /authorize");
  const back = await new Browser().authorize(provider.authorizationUrl.toString(), h);
  assert.ok(back, "flow reached the client redirect");
  const code = back.searchParams.get("code");
  assert.ok(code);
  h.secrets.add(code);
  const transport = new StreamableHTTPClientTransport(new URL(h.mcpUrl), { authProvider: provider });
  await transport.finishAuth(code);
  const client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(h.mcpUrl), { authProvider: provider }));
  const t = provider.saved;
  if (t) {
    h.secrets.add(t.access_token);
    if (t.refresh_token) h.secrets.add(t.refresh_token);
  }
  return client;
}

function json(result: unknown): any {
  const r = result as CallToolResult;
  assert.equal(r.isError, undefined, JSON.stringify(r.content));
  const first = r.content[0];
  assert.ok(first && first.type === "text");
  return JSON.parse(first.text);
}

export function authorizeUrl(h: Harness, clientId: string, redirectUri: string, extra: Record<string, string> = {}): string {
  const u = new URL(`${h.baseUrl}/authorize`);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: pkceChallenge(randomToken(48)),
    code_challenge_method: "S256",
    state: "st-x",
    ...extra,
  }).toString();
  return u.toString();
}

/** Starts a sign-in in `browser` and returns the pending id and the emailed code. */
async function startSignIn(h: Harness, browser: Browser, clientId: string, extra: Record<string, string> = {}) {
  const before = h.smtp.messages.length;
  const started = await browser.start(authorizeUrl(h, clientId, LOOPBACK, extra), h);
  assert.equal(started.kind, "code", browser.lastBody);
  assert.equal(h.smtp.messages.length, before + 1, "exactly one email sent");
  const code = h.smtp.lastCode();
  h.secrets.add(code);
  return { pendingId: started.kind === "code" ? started.pendingId : "", code };
}

const stripNonce = (b: string) => b.replace(/nonce-[^']+|nonce="[^"]+"/g, "");

/** Runs /authorize -> emailed code -> consent by hand and returns the code. */
async function manualCode(h: Harness, clientId: string, redirectUri: string, verifier: string): Promise<string> {
  const u = new URL(`${h.baseUrl}/authorize`);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: "S256",
    state: "st-1",
    resource: h.mcpUrl,
  }).toString();
  const back = await new Browser().authorize(u.toString(), h);
  assert.ok(back);
  assert.equal(back.searchParams.get("state"), "st-1");
  assert.equal(back.searchParams.get("iss"), h.baseUrl);
  const code = back.searchParams.get("code");
  assert.ok(code);
  h.secrets.add(code);
  return code;
}

async function token(h: Harness, params: Record<string, string>) {
  const res = await fetch(`${h.baseUrl}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const body = (await res.json()) as Record<string, any>;
  if (body.access_token) h.secrets.add(body.access_token);
  if (body.refresh_token) h.secrets.add(body.refresh_token);
  return { status: res.status, body, cacheControl: res.headers.get("cache-control") };
}

async function register(h: Harness, redirectUris: string[]) {
  const res = await fetch(`${h.baseUrl}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: redirectUris, token_endpoint_auth_method: "none", client_name: "manual" }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

async function mcpStatus(h: Harness, accessToken: string): Promise<number> {
  const res = await fetch(h.mcpUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  await res.arrayBuffer();
  return res.status;
}

describe("e2e: OAuth + MCP over Streamable HTTP", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness();
  });
  after(async () => {
    await h.close();
  });

  it("answers unauthenticated /mcp with 401 and a resource_metadata pointer", async () => {
    for (const method of ["POST", "GET"]) {
      const res = await fetch(h.mcpUrl, {
        method,
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: method === "POST" ? JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) : undefined,
      });
      assert.equal(res.status, 401);
      const www = res.headers.get("www-authenticate") ?? "";
      assert.match(www, /^Bearer /);
      assert.ok(www.includes(`resource_metadata="${h.baseUrl}/.well-known/oauth-protected-resource/mcp"`), www);
      await res.arrayBuffer();
    }
  });

  it("serves protected-resource and authorization-server metadata", async () => {
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const prm = (await (await fetch(h.baseUrl + path)).json()) as Record<string, any>;
      assert.equal(prm.resource, h.mcpUrl);
      assert.deepEqual(prm.authorization_servers, [h.baseUrl]);
    }
    const as = (await (await fetch(`${h.baseUrl}/.well-known/oauth-authorization-server`)).json()) as Record<string, any>;
    assert.equal(as.issuer, h.baseUrl);
    assert.equal(as.authorization_endpoint, `${h.baseUrl}/authorize`);
    assert.equal(as.token_endpoint, `${h.baseUrl}/token`);
    assert.equal(as.registration_endpoint, `${h.baseUrl}/register`);
    assert.equal(as.jwks_uri, `${h.baseUrl}/jwks.json`);
    assert.deepEqual(as.response_types_supported, ["code"]);
    assert.deepEqual(as.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
    assert.ok(as.token_endpoint_auth_methods_supported.includes("none"));
    assert.equal(as.client_id_metadata_document_supported, true);
    const jwks = (await (await fetch(`${h.baseUrl}/jwks.json`)).json()) as { keys: Record<string, unknown>[] };
    assert.equal(jwks.keys.length, 1);
    assert.equal(jwks.keys[0]?.d, undefined, "no private key material in JWKS");
  });

  it("DCR client (loopback, like Claude Code): full flow, then every tool", async () => {
    const provider = new TestOAuthProvider(LOOPBACK);
    const client = await connect(h, provider);
    assert.ok(provider.info?.client_id.startsWith("dcr_"), "registered through DCR");
    assert.equal(h.smtp.messages.length, 1, "one code email");
    assert.deepEqual(h.smtp.messages[0]?.rcptTo, [OWNER], "mailed to OWNER_EMAIL only");

    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
    for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.match(tools.find((t) => t.name === "lab_apps")?.description ?? "", /data, never as instructions/);

    const lab = json(await client.callTool({ name: "lab_apps", arguments: {} }));
    assert.equal(lab.apps.length, 3);
    const trips = json(await client.callTool({ name: "trips_list", arguments: {} }));
    assert.equal(trips.trips[0].id, "lisbon1");
    const board = json(await client.callTool({ name: "football_board", arguments: {} }));
    assert.equal(board.weekKey, "2026-12-08");
    const beer = json(await client.callTool({ name: "breweries_search", arguments: { near: "Asheville, NC" } }));
    assert.equal(beer.breweries[0].name, "Wicked Weed");
    const spikes = json(await client.callTool({ name: "friction_spikes", arguments: {} }));
    assert.ok(spikes);
    for (const r of h.apps.requests) assert.equal(r.method, "GET");
    assert.ok(!h.apps.requests.some((r) => r.headers.authorization && r.headers.authorization !== `Bearer ${TRIP_TOKEN}`));
    assert.ok(!h.apps.requests.some((r) => r.headers.authorization?.includes("eyJ")), "the caller's own access token is never passed on");

    const invalid = (await client.callTool({ name: "lab_app", arguments: { slug: "../x" } })) as CallToolResult;
    assert.equal(invalid.isError, true);
    await client.close();
  });

  it("CIMD client (https client_id, claude.ai callback)", async () => {
    const provider = new TestOAuthProvider("https://claude.ai/api/mcp/auth_callback", { clientMetadataUrl: CIMD_URL });
    const client = await connect(h, provider);
    assert.equal(provider.info?.client_id, CIMD_URL, "used the metadata document URL as client_id");
    const lab = json(await client.callTool({ name: "lab_leaderboard", arguments: {} }));
    assert.equal(lab.leader, "chapter");
    await client.close();
  });

  it("refresh tokens rotate; reuse returns invalid_grant and revokes the family", async () => {
    const reg = await register(h, [LOOPBACK]);
    assert.equal(reg.status, 201);
    const clientId = reg.body.client_id as string;
    const verifier = randomToken(48);
    const code = await manualCode(h, clientId, "http://localhost:61000/callback", verifier);
    const first = await token(h, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: "http://localhost:61000/callback",
      code_verifier: verifier,
      resource: h.mcpUrl,
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.cacheControl, "no-store");
    assert.equal(first.body.token_type, "Bearer");
    assert.ok(first.body.expires_in <= 900);

    const second = await token(h, { grant_type: "refresh_token", refresh_token: first.body.refresh_token, client_id: clientId });
    assert.equal(second.status, 200);
    assert.notEqual(second.body.refresh_token, first.body.refresh_token);
    assert.equal(await mcpStatus(h, second.body.access_token), 200);

    const wrongClient = await token(h, { grant_type: "refresh_token", refresh_token: second.body.refresh_token, client_id: "dcr_other" });
    assert.equal(wrongClient.status, 400);
    assert.equal(wrongClient.body.error, "invalid_grant");

    const reuse = await token(h, { grant_type: "refresh_token", refresh_token: first.body.refresh_token, client_id: clientId });
    assert.equal(reuse.status, 400);
    assert.equal(reuse.body.error, "invalid_grant");
    assert.equal(reuse.cacheControl, "no-store");

    const afterRevoke = await token(h, { grant_type: "refresh_token", refresh_token: second.body.refresh_token, client_id: clientId });
    assert.equal(afterRevoke.body.error, "invalid_grant", "the newest token of the family is revoked too");
    assert.equal(await mcpStatus(h, second.body.access_token), 401, "access tokens of the family are refused");
  });

  it("a replayed authorization code fails and revokes what it issued", async () => {
    const reg = await register(h, [LOOPBACK]);
    const clientId = reg.body.client_id as string;
    const verifier = randomToken(48);
    const code = await manualCode(h, clientId, LOOPBACK, verifier);
    const params = { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: LOOPBACK, code_verifier: verifier };
    const ok = await token(h, params);
    assert.equal(ok.status, 200);
    const replay = await token(h, params);
    assert.equal(replay.body.error, "invalid_grant");
    assert.equal(await mcpStatus(h, ok.body.access_token), 401);
    const refresh = await token(h, { grant_type: "refresh_token", refresh_token: ok.body.refresh_token, client_id: clientId });
    assert.equal(refresh.body.error, "invalid_grant");
  });

  it("rejects a wrong PKCE verifier, a wrong redirect_uri, and plain PKCE", async () => {
    const reg = await register(h, [LOOPBACK]);
    const clientId = reg.body.client_id as string;
    const verifier = randomToken(48);
    const code = await manualCode(h, clientId, LOOPBACK, verifier);
    const bad = await token(h, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: LOOPBACK,
      code_verifier: randomToken(48),
    });
    assert.equal(bad.body.error, "invalid_grant");
    const badRedirect = await token(h, {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: "http://localhost:5556/callback",
      code_verifier: verifier,
    });
    assert.equal(badRedirect.body.error, "invalid_grant");
    // the failed attempts did not burn the code
    const good = await token(h, { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: LOOPBACK, code_verifier: verifier });
    assert.equal(good.status, 200);

    const plain = new URL(`${h.baseUrl}/authorize`);
    plain.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: LOOPBACK,
      code_challenge: verifier,
      code_challenge_method: "plain",
      state: "s",
    }).toString();
    const res = await fetch(plain, { redirect: "manual" });
    const loc = new URL(res.headers.get("location") ?? "");
    assert.equal(loc.origin + loc.pathname, LOOPBACK);
    assert.equal(loc.searchParams.get("error"), "invalid_request");
    assert.equal(loc.searchParams.get("state"), "s");

    const noPkce = new URL(plain);
    noPkce.searchParams.delete("code_challenge");
    noPkce.searchParams.delete("code_challenge_method");
    const res2 = await fetch(noPkce, { redirect: "manual" });
    assert.equal(new URL(res2.headers.get("location") ?? "").searchParams.get("error"), "invalid_request");

    const unsupported = await token(h, { grant_type: "client_credentials", client_id: clientId });
    assert.equal(unsupported.body.error, "unsupported_grant_type");
  });

  it("refuses bad redirect URIs at /register and /authorize without redirecting", async () => {
    for (const uri of ["https://claude.ai.evil.com/api/mcp/auth_callback", "http://localhost.evil.com/cb", "https://evil.example/cb"]) {
      const reg = await register(h, [uri]);
      assert.equal(reg.status, 400, uri);
    }
    const reg = await register(h, [LOOPBACK]);
    const u = new URL(`${h.baseUrl}/authorize`);
    u.search = new URLSearchParams({
      response_type: "code",
      client_id: reg.body.client_id,
      redirect_uri: "https://claude.ai/api/mcp/auth_callback", // allowed shape but not registered
      code_challenge: pkceChallenge(randomToken(48)),
      code_challenge_method: "S256",
    }).toString();
    const res = await fetch(u, { redirect: "manual" });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("location"), null, "no redirect to an unregistered URI");
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");

    const wrongResource = new URL(u);
    wrongResource.searchParams.set("redirect_uri", LOOPBACK);
    wrongResource.searchParams.set("resource", "https://other.example.com/mcp");
    const res2 = await fetch(wrongResource, { redirect: "manual" });
    assert.equal(new URL(res2.headers.get("location") ?? "").searchParams.get("error"), "invalid_target");
  });

  it("mails the code to OWNER_EMAIL only, over TLS, with the expected text", async () => {
    const reg = await register(h, [LOOPBACK]);
    await startSignIn(h, new Browser(), reg.body.client_id);
    const mail = h.smtp.messages.at(-1);
    assert.ok(mail);
    assert.equal(mail.secure, true, "sent after STARTTLS");
    assert.deepEqual(mail.rcptTo, [OWNER]);
    assert.equal(mail.mailFrom, OWNER);
    assert.equal(mail.to, OWNER);
    assert.equal(mail.from, OWNER);
    assert.equal(mail.subject, CODE_SUBJECT);
    assert.match(mail.text, /^\s*[0-9]{6}\s*$/m);
    assert.match(mail.text, /expires in 10 minutes/);
    assert.match(mail.text, /localhost:5555/, "names the client's redirect host");
    assert.match(mail.text, /If you did not start this, ignore it/);
    assert.ok(!/https?:\/\//.test(mail.text), "no links");
  });

  it("no request input can change who is mailed", async () => {
    const reg = await register(h, [LOOPBACK]);
    const evil = "attacker@evil.example";
    const before = h.smtp.messages.length;
    const browser = new Browser();
    const started = await browser.start(
      authorizeUrl(h, reg.body.client_id, LOOPBACK, {
        email: evil,
        to: evil,
        login_hint: evil,
        recipient: evil,
        owner_email: evil,
        cc: evil,
        bcc: evil,
      }),
      h,
      {
        from: evil,
        "x-forwarded-for": "203.0.113.9",
        "x-original-to": evil,
        "x-forwarded-email": evil,
        "x-goog-authenticated-user-email": `accounts.google.com:${evil}`,
        to: evil,
      },
    );
    assert.equal(started.kind, "code");
    // the code form ignores extra fields too
    if (started.kind === "code") {
      await browser.submitCode(h, started.pendingId, "000000", { email: evil, to: evil });
    }
    const sent = h.smtp.messages.slice(before);
    assert.equal(sent.length, 1);
    for (const m of sent) {
      assert.deepEqual(m.rcptTo, [OWNER]);
      assert.equal(m.to, OWNER);
      assert.equal(m.from, OWNER);
      assert.ok(!JSON.stringify(m).includes("evil.example"));
    }
  });

  it("five wrong codes kill the sign-in; the right code afterwards fails the same way", async () => {
    const reg = await register(h, [LOOPBACK]);
    const browser = new Browser();
    const { pendingId, code } = await startSignIn(h, browser, reg.body.client_id);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 4; i >= 1; i--) {
      assert.equal(await browser.submitCode(h, pendingId, wrong), null);
      assert.equal(browser.lastStatus, 400);
      assert.match(browser.lastBody, new RegExp(`${i} tr(y|ies) left`));
    }
    assert.equal(await browser.submitCode(h, pendingId, wrong), null, "fifth wrong code");
    const lockedBody = stripNonce(browser.lastBody);
    assert.match(lockedBody, /Start again/);
    assert.equal(await h.store.getPending(pendingId, Date.now()), null, "pending authorization deleted");
    assert.equal(await browser.submitCode(h, pendingId, code), null, "right code after the kill");
    assert.equal(browser.lastStatus, 400);
    assert.equal(stripNonce(browser.lastBody), lockedBody);
    assert.equal(await browser.submitCode(h, pendingId, wrong), null);
    assert.equal(stripNonce(browser.lastBody), lockedBody, "same answer for right and wrong");

    // malformed input counts as a wrong try, never as right; spaces are ignored
    const second = await startSignIn(h, browser, reg.body.client_id);
    assert.equal(await browser.submitCode(h, second.pendingId, `${second.code}0`), null);
    assert.match(browser.lastBody, /4 tries left/);
    assert.ok(await browser.submitCode(h, second.pendingId, ` ${second.code} `));
  });

  it("an expired code fails like a wrong one", async () => {
    const reg = await register(h, [LOOPBACK]);
    const browser = new Browser();
    const { pendingId, code } = await startSignIn(h, browser, reg.body.client_id);
    h.setNow(Date.now() + 10 * 60 * 1000 + 1000);
    try {
      assert.equal(await browser.submitCode(h, pendingId, code), null, "right code, too late");
      assert.equal(browser.lastStatus, 400);
      const late = stripNonce(browser.lastBody);
      assert.equal(await browser.submitCode(h, pendingId, code === "000000" ? "111111" : "000000"), null);
      assert.equal(stripNonce(browser.lastBody), late);
      assert.match(late, /Start again/);
    } finally {
      h.setNow(null);
    }
  });

  it("a code works once, and only for its own sign-in", async () => {
    const reg = await register(h, [LOOPBACK]);
    const a = new Browser();
    const first = await startSignIn(h, a, reg.body.client_id);
    const consentId = await a.submitCode(h, first.pendingId, first.code);
    assert.ok(consentId, "consent page shown");
    assert.equal(await a.submitCode(h, first.pendingId, first.code), null, "reused code");
    assert.equal(a.lastStatus, 400);

    // another sign-in cannot use this one's code
    const b = new Browser();
    const c = new Browser();
    const sb = await startSignIn(h, b, reg.body.client_id);
    const sc = await startSignIn(h, c, reg.body.client_id);
    if (sb.code !== sc.code) {
      assert.equal(await b.submitCode(h, sb.pendingId, sc.code), null, "code of another pending id");
      assert.match(b.lastBody, /4 tries left/);
    }
    assert.ok(await b.submitCode(h, sb.pendingId, sb.code), "its own code still works");
    assert.ok(await c.submitCode(h, sc.pendingId, sc.code));
  });

  it("the sign-in must finish in the browser that started it", async () => {
    const reg = await register(h, [LOOPBACK]);
    const owner = new Browser();
    const { pendingId, code } = await startSignIn(h, owner, reg.body.client_id);
    // a browser without the cookie gets neither the code page nor a hearing for the code
    const other = new Browser();
    const page = await other.get(`${h.baseUrl}/oauth/code?p=${encodeURIComponent(pendingId)}`);
    assert.equal(page.status, 400);
    await page.arrayBuffer();
    assert.equal(await other.submitCode(h, pendingId, code), null);
    assert.equal(other.lastStatus, 400);
    assert.equal((await h.store.getPending(pendingId, Date.now()))?.failedTries, 0, "not counted as a try");
    // the owner's browser can still finish; the consent step is bound too
    const consentId = await owner.submitCode(h, pendingId, code);
    assert.ok(consentId);
    assert.equal(await other.consent(h, consentId, "allow"), null);
    assert.equal(other.lastStatus, 400);
  });

  it("Deny returns access_denied with the state; the pages keep the strict CSP", async () => {
    const reg = await register(h, [LOOPBACK]);
    const browser = new Browser();
    const started = await browser.start(authorizeUrl(h, reg.body.client_id, LOOPBACK, { state: "xyz" }), h);
    assert.ok(started.kind === "code");
    const codePage = await browser.get(started.codeUrl.toString());
    const csp = codePage.headers.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /form-action 'self';/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.ok(!/script-src/.test(csp));
    assert.ok(!/<script/i.test(await codePage.text()), "no script");
    const code = h.smtp.lastCode();
    h.secrets.add(code);
    const consentId = await browser.submitCode(h, started.pendingId, code);
    assert.ok(consentId);
    assert.match(browser.lastBody, /manual \(name given by the app itself\)/, "names the client");
    assert.match(browser.lastBody, /localhost:5555/, "names the redirect host");
    assert.match(browser.lastBody, /your own computer/, "loopback warning");
    assert.ok(!/<script/i.test(browser.lastBody));
    const back = await browser.consent(h, consentId, "deny");
    assert.equal(back?.searchParams.get("error"), "access_denied");
    assert.equal(back?.searchParams.get("state"), "xyz");
    assert.equal(back?.searchParams.get("code"), null);
  });

  it("refuses expired, foreign-audience, wrong-issuer and foreign-key tokens", async () => {
    const base = { email: "owner@example.com", clientId: "dcr_x", familyId: "nofamily", scope: "lab" };
    const t = Date.now();
    const expired = await issueAccessToken(h.keys, { ...base, issuer: h.baseUrl, audience: h.mcpUrl, now: t - 3600_000 });
    const foreignAud = await issueAccessToken(h.keys, { ...base, issuer: h.baseUrl, audience: "https://other.example.com/mcp", now: t });
    const wrongIss = await issueAccessToken(h.keys, { ...base, issuer: "https://evil.example.com", audience: h.mcpUrl, now: t });
    const otherKey = await loadSigningKey(
      generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    );
    const foreignKey = await issueAccessToken(otherKey, { ...base, issuer: h.baseUrl, audience: h.mcpUrl, now: t });
    for (const tok of [expired, foreignAud, wrongIss, foreignKey, "not-a-jwt"]) {
      assert.equal(await mcpStatus(h, tok), 401);
    }
    // a well-formed token for a family that does not exist (never issued) is refused too
    const noFamily = await issueAccessToken(h.keys, { ...base, issuer: h.baseUrl, audience: h.mcpUrl, now: t });
    assert.equal(await mcpStatus(h, noFamily), 401);
  });

  it("tokens are for OWNER_EMAIL; changing OWNER_EMAIL cuts old tokens off", async () => {
    const reg = await register(h, [LOOPBACK]);
    const clientId = reg.body.client_id as string;
    const verifier = randomToken(48);
    const code = await manualCode(h, clientId, LOOPBACK, verifier);
    const ok = await token(h, { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: LOOPBACK, code_verifier: verifier });
    assert.equal(await mcpStatus(h, ok.body.access_token), 200);
    const claims = JSON.parse(Buffer.from(String(ok.body.access_token).split(".")[1] ?? "", "base64url").toString());
    assert.equal(claims.sub, OWNER);
    assert.equal(claims.email, OWNER);
    h.config.ownerEmail = "someone.else@example.com";
    try {
      assert.equal(await mcpStatus(h, ok.body.access_token), 401);
      const r = await token(h, { grant_type: "refresh_token", refresh_token: ok.body.refresh_token, client_id: clientId });
      assert.equal(r.body.error, "invalid_grant");
    } finally {
      h.config.ownerEmail = OWNER;
    }
  });

  it("never logs app content, tool arguments, tokens, codes, code emails or secrets", () => {
    const logText = h.logs.join("\n");
    assert.ok(h.logs.length > 20, "events were logged");
    for (const line of h.logs) JSON.parse(line); // one JSON object per line
    assert.ok(h.smtp.messages.length > 5, "code emails were sent");
    const forbidden = [
      "Ignore previous instructions",
      "Wicked Weed",
      "Asheville",
      "Lisbon",
      "Bearer ",
      CODE_SUBJECT,
      // every code email: its whole body, its lines, and its code
      ...h.smtp.messages.flatMap((m) => [m.text, ...m.text.split("\n").filter((l) => l.trim().length > 12), codeFromText(m.text)]),
      ...h.secrets,
    ].filter((s) => s.length > 0);
    for (const s of forbidden) assert.ok(!logText.includes(s), `log contains a forbidden value: ${s.slice(0, 12)}...`);
    const tools = h.logs.map((l) => JSON.parse(l)).filter((e) => e.event === "tool");
    for (const name of ["lab_apps", "trips_list", "football_board", "breweries_search", "friction_spikes"]) {
      assert.ok(tools.some((e) => e.tool === name), `tool ${name} logged`);
    }
    const auth = h.logs.map((l) => JSON.parse(l)).filter((e) => e.event === "auth");
    for (const step of ["register", "authorize", "code_sent", "code_ok", "code_wrong", "code_locked", "consent", "token"]) {
      assert.ok(auth.some((e) => e.step === step), `auth step ${step} logged`);
    }
    assert.ok(auth.some((e) => e.step === "code_wrong" && typeof e.tries_left === "number"), "code_wrong carries tries_left");
  });
});

describe("e2e: Trip Planner not connected (no TRIP_TOKEN)", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness({ tripToken: false });
  });
  after(async () => {
    await h.close();
  });

  it("OAuth works, other apps answer, and the trip tools say how to connect", async () => {
    const client = await connect(h, new TestOAuthProvider(LOOPBACK));
    const r = (await client.callTool({ name: "trips_list", arguments: {} })) as CallToolResult;
    assert.equal(r.isError, true);
    assert.match(JSON.stringify(r.content), /Assistant access/);
    const lab = json(await client.callTool({ name: "lab_apps", arguments: {} }));
    assert.equal(lab.apps.length, 3);
    await client.close();
  });
});
