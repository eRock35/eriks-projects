import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { SignJWT, UnsecuredJWT } from "jose";
import {
  deriveCodeKey,
  generateSignInCode,
  hashSignInCode,
  isSignInCodeShape,
  isValidCodeChallenge,
  pkceChallenge,
  randomToken,
  safeEqual,
  verifyPkce,
} from "../src/oauth/crypto.js";
import { codeEmailText, createCodeMailer, SendError } from "../src/oauth/mailer.js";
import type { PendingRecord } from "../src/store/types.js";
import { issueAccessToken, loadSigningKey, verifyAccessToken } from "../src/oauth/tokens.js";
import { MemoryStore } from "../src/store/memory.js";
import { rateLimit } from "../src/oauth/ratelimit.js";
import type { Request, Response } from "express";

const pem = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;

describe("PKCE", () => {
  it("verifies S256 per RFC 7636 appendix B", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    assert.equal(pkceChallenge(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    assert.ok(verifyPkce(verifier, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"));
  });
  it("rejects wrong, missing, short and plain verifiers", () => {
    const v = randomToken(48);
    const c = pkceChallenge(v);
    assert.ok(!verifyPkce(randomToken(48), c));
    assert.ok(!verifyPkce(undefined, c));
    assert.ok(!verifyPkce("short", pkceChallenge("short")));
    assert.ok(!verifyPkce(v, v), "plain method (challenge == verifier) does not verify");
    assert.ok(!verifyPkce(v + " ", c));
  });
  it("validates the challenge shape", () => {
    assert.ok(isValidCodeChallenge(pkceChallenge(randomToken())));
    assert.ok(!isValidCodeChallenge("abc"));
    assert.ok(!isValidCodeChallenge(createHash("sha256").update("x").digest("base64")));
  });
  it("safeEqual compares in constant time and handles length differences", () => {
    assert.ok(safeEqual("abc", "abc"));
    assert.ok(!safeEqual("abc", "abd"));
    assert.ok(!safeEqual("abc", "abcd"));
  });
});

describe("access tokens", () => {
  const opts = { issuer: "https://mcp.example.com", audience: "https://mcp.example.com/mcp" };
  const claims = { email: "owner@example.com", clientId: "dcr_x", familyId: "f1", scope: "lab" };

  it("round-trips and carries the expected claims", async () => {
    const keys = await loadSigningKey(pem());
    const now = Date.now();
    const tok = await issueAccessToken(keys, { ...opts, now, ...claims });
    const v = await verifyAccessToken(keys, tok, { ...opts, now });
    assert.equal(v.email, "owner@example.com");
    assert.equal(v.clientId, "dcr_x");
    assert.equal(v.familyId, "f1");
    assert.ok(v.jti.length > 10);
    assert.ok(v.expiresAt - Math.floor(now / 1000) <= 900);
  });

  it("rejects wrong audience, wrong issuer, expiry, other keys, alg none and HS256", async () => {
    const keys = await loadSigningKey(pem());
    const now = Date.now();
    const tok = await issueAccessToken(keys, { ...opts, now, ...claims });
    await assert.rejects(verifyAccessToken(keys, tok, { ...opts, audience: "https://mcp.example.com/other", now }));
    await assert.rejects(verifyAccessToken(keys, tok, { ...opts, issuer: "https://evil.example.com", now }));
    await assert.rejects(verifyAccessToken(keys, tok, { ...opts, now: now + 11 * 60 * 1000 }));
    const other = await loadSigningKey(pem());
    await assert.rejects(verifyAccessToken(other, tok, { ...opts, now }));
    const none = new UnsecuredJWT({ email: claims.email, client_id: "x", scope: "lab", fid: "f1" })
      .setIssuer(opts.issuer)
      .setAudience(opts.audience)
      .setSubject(claims.email)
      .setIssuedAt()
      .setExpirationTime("5m")
      .encode();
    await assert.rejects(verifyAccessToken(keys, none, { ...opts, now }));
    const hs = await new SignJWT({ email: claims.email, client_id: "x", scope: "lab", fid: "f1" })
      .setProtectedHeader({ alg: "HS256", typ: "at+jwt" })
      .setIssuer(opts.issuer)
      .setAudience(opts.audience)
      .setSubject(claims.email)
      .setIssuedAt()
      .setJti("j")
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("secret-secret-secret-secret-secret"));
    await assert.rejects(verifyAccessToken(keys, hs, { ...opts, now }));
  });

  it("loads PEM, PEM with escaped newlines and JWK; rejects other key types without echoing them", async () => {
    const p = pem();
    const a = await loadSigningKey(p);
    const b = await loadSigningKey(p.replace(/\n/g, "\\n"));
    assert.equal(a.kid, b.kid);
    const jwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
    const c = await loadSigningKey(JSON.stringify(jwk));
    assert.equal(c.publicJwk.d, undefined);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    await assert.rejects(loadSigningKey(rsa), /P-256/);
    await assert.rejects(loadSigningKey("not a key SECRETVALUE"), (err: Error) => !err.message.includes("SECRETVALUE"));
  });
});

describe("store: codes, rotation, reuse", () => {
  const now = 1_000_000;
  const code = {
    clientId: "c1",
    redirectUri: "http://localhost/cb",
    codeChallenge: "x",
    email: "owner@example.com",
    scope: "lab",
    used: false,
    expiresAt: now + 60_000,
  };

  it("a code is single use; replay revokes the family", async () => {
    const s = new MemoryStore();
    await s.putCode("h1", code);
    const fam = { id: "fam1", expiresAt: now + 1e9 };
    assert.equal((await s.redeemCode("h1", () => false, fam, now)).status, "invalid", "failed check does not consume");
    assert.equal((await s.redeemCode("h1", () => true, fam, now)).status, "ok");
    assert.equal((await s.getFamily("fam1", now))?.revoked, false);
    const replay = await s.redeemCode("h1", () => true, { id: "fam2", expiresAt: now + 1e9 }, now);
    assert.deepEqual(replay, { status: "replayed", revokedFamilyId: "fam1" });
    assert.equal((await s.getFamily("fam1", now))?.revoked, true);
    assert.equal(await s.getFamily("fam2", now), null);
  });

  it("expired codes and pending records are treated as absent; pending is consumed once", async () => {
    const s = new MemoryStore();
    await s.putCode("h2", { ...code, expiresAt: now - 1 });
    assert.equal((await s.redeemCode("h2", () => true, { id: "f", expiresAt: now + 1 }, now)).status, "invalid");
    await s.putPending("p1", {
      stage: "code",
      clientId: "c",
      redirectUri: "u",
      codeChallenge: "c",
      scope: "lab",
      bindingHash: "b",
      expiresAt: now + 1000,
    });
    assert.ok(await s.consumePending("p1", now));
    assert.equal(await s.consumePending("p1", now), null);
  });

  it("refresh rotation: old token invalid after use, reuse revokes the family", async () => {
    const s = new MemoryStore();
    await s.putCode("h3", code);
    await s.redeemCode("h3", () => true, { id: "famR", expiresAt: now + 1e9 }, now);
    await s.putRefresh("r1", {
      familyId: "famR",
      clientId: "c1",
      email: "owner@example.com",
      scope: "lab",
      used: false,
      familyExpiresAt: now + 1e9,
      expiresAt: now + 1e6,
    });
    assert.equal((await s.rotateRefresh("r1", "other-client", "r2", 1e6, now)).status, "invalid");
    const ok = await s.rotateRefresh("r1", "c1", "r2", 1e6, now);
    assert.equal(ok.status, "ok");
    const ok2 = await s.rotateRefresh("r2", "c1", "r3", 1e6, now);
    assert.equal(ok2.status, "ok");
    const reuse = await s.rotateRefresh("r1", "c1", "r4", 1e6, now);
    assert.deepEqual(reuse, { status: "reused", revokedFamilyId: "famR" });
    assert.equal((await s.rotateRefresh("r3", "c1", "r5", 1e6, now)).status, "reused", "family is dead");
    assert.equal((await s.rotateRefresh("nope", "c1", "r6", 1e6, now)).status, "invalid");
  });

  it("refresh tokens never outlive their family", async () => {
    const s = new MemoryStore();
    await s.putCode("h4", code);
    await s.redeemCode("h4", () => true, { id: "famE", expiresAt: now + 500 }, now);
    await s.putRefresh("r1", {
      familyId: "famE",
      clientId: "c1",
      email: "owner@example.com",
      scope: "lab",
      used: false,
      familyExpiresAt: now + 500,
      expiresAt: now + 400,
    });
    const r = await s.rotateRefresh("r1", "c1", "r2", 1e6, now);
    assert.equal(r.status, "ok");
    if (r.status === "ok") assert.equal(r.next.expiresAt, now + 500);
    assert.equal((await s.rotateRefresh("r2", "c1", "r3", 1e6, now + 600)).status, "invalid");
  });
});

describe("sign-in codes", () => {
  it("are 6 digits, uniformly spread, from the CSPRNG", () => {
    const counts = new Array<number>(10).fill(0);
    const firstDigit = new Array<number>(10).fill(0);
    const N = 20_000;
    for (let i = 0; i < N; i++) {
      const c = generateSignInCode();
      assert.ok(isSignInCodeShape(c), c);
      for (const d of c) counts[Number(d)]!++;
      firstDigit[Number(c[0])]!++;
    }
    // each digit ~ N*6/10 = 12000 and first digit ~ 2000 (a padStart bug or modulo bias would skew these)
    for (const n of counts) assert.ok(n > 11_300 && n < 12_700, `digit count ${n}`);
    for (const n of firstDigit) assert.ok(n > 1_700 && n < 2_300, `first digit count ${n}`);
  });

  it("shape check accepts exactly six ASCII digits", () => {
    for (const ok of ["000000", "123456", "999999"]) assert.ok(isSignInCodeShape(ok));
    for (const bad of ["12345", "1234567", "12345a", " 123456", "１２３４５６", "", "12 456"]) assert.ok(!isSignInCodeShape(bad), bad);
  });

  it("hashes are keyed by the signing key and bound to the pending id", async () => {
    const k1 = deriveCodeKey((await loadSigningKey(pem())).privateKey);
    const k2 = deriveCodeKey((await loadSigningKey(pem())).privateKey);
    const h = hashSignInCode(k1, "pending-a", "123456");
    assert.equal(h, hashSignInCode(k1, "pending-a", "123456"));
    assert.notEqual(h, hashSignInCode(k1, "pending-b", "123456"), "other pending id");
    assert.notEqual(h, hashSignInCode(k1, "pending-a", "123457"));
    assert.notEqual(h, hashSignInCode(k2, "pending-a", "123456"), "other server key");
    assert.ok(!h.includes("123456"));
  });
});

describe("store: sign-in code attempts and send counter", () => {
  const now = 5_000_000;
  const pending = (over: Partial<PendingRecord> = {}): PendingRecord => ({
    stage: "code",
    clientId: "c",
    redirectUri: "http://localhost/cb",
    codeChallenge: "x",
    scope: "lab",
    bindingHash: "b",
    codeHash: "H",
    failedTries: 0,
    expiresAt: now + 600_000,
    ...over,
  });
  const opts = { maxTries: 5, consentTtlMs: 600_000 };

  it("ok moves to consent and drops the code hash; it cannot be used twice", async () => {
    const s = new MemoryStore();
    await s.putPending("p", pending());
    const r = await s.attemptCode("p", () => "ok", opts, now);
    assert.equal(r.status, "ok");
    const rec = await s.getPending("p", now);
    assert.equal(rec?.stage, "consent");
    assert.equal(rec?.codeHash, undefined);
    assert.equal((await s.attemptCode("p", () => "ok", opts, now)).status, "gone", "single use");
  });

  it("counts wrong tries, deletes at five, and ignores rejected (wrong browser) attempts", async () => {
    const s = new MemoryStore();
    await s.putPending("p", pending());
    assert.deepEqual(await s.attemptCode("p", () => "reject", opts, now), { status: "rejected" });
    for (let left = 4; left >= 1; left--) {
      assert.deepEqual(await s.attemptCode("p", () => "wrong", opts, now), { status: "wrong", triesLeft: left });
    }
    assert.deepEqual(await s.attemptCode("p", () => "wrong", opts, now), { status: "locked" });
    assert.equal(await s.getPending("p", now), null);
    assert.deepEqual(await s.attemptCode("p", () => "ok", opts, now), { status: "gone" });
  });

  it("expired records are gone, whatever the code", async () => {
    const s = new MemoryStore();
    await s.putPending("p", pending({ expiresAt: now - 1 }));
    let called = false;
    const r = await s.attemptCode("p", () => ((called = true), "ok"), opts, now);
    assert.equal(r.status, "gone");
    assert.equal(called, false);
  });

  it("reserveSend enforces every window and counts only accepted sends", async () => {
    const s = new MemoryStore();
    const windows = [
      { windowMs: 1000, max: 2 },
      { windowMs: 10_000, max: 3 },
    ];
    assert.equal(await s.reserveSend(windows, 0), true);
    assert.equal(await s.reserveSend(windows, 1), true);
    assert.equal(await s.reserveSend(windows, 2), false, "short window full");
    assert.equal(await s.reserveSend(windows, 1001), true);
    assert.equal(await s.reserveSend(windows, 2002), false, "long window full");
    assert.equal(await s.reserveSend(windows, 10_001), true, "first send left the long window");
  });
});

describe("code mailer", () => {
  it("refuses to send without a password, and the text has the code but no links", async () => {
    const m = createCodeMailer({ host: "127.0.0.1", port: 1, user: "u", password: undefined }, "owner@example.com");
    assert.equal(m.available(), false);
    await assert.rejects(m.sendCode({ code: "123456", redirectHost: "claude.ai" }), SendError);
    const text = codeEmailText("123456", "claude.ai");
    assert.match(text, /^ {4}123456$/m);
    assert.match(text, /expires in 10 minutes/);
    assert.match(text, /claude\.ai/);
    assert.match(text, /If you did not start this, ignore it/);
    assert.ok(!/https?:|www\./.test(text));
  });
});

describe("rate limit", () => {
  it("allows max requests per window per IP, then 429", () => {
    let t = 0;
    const mw = rateLimit({ windowMs: 1000, max: 2, now: () => t });
    const call = (ip: string) => {
      let status = 200;
      let nexted = false;
      const res = {
        set: () => res,
        status: (s: number) => ((status = s), res),
        json: () => res,
      } as unknown as Response;
      mw({ ip } as Request, res, () => (nexted = true));
      return nexted ? 200 : status;
    };
    assert.deepEqual([call("a"), call("a"), call("a"), call("b")], [200, 200, 429, 200]);
    t = 1001;
    assert.equal(call("a"), 200);
  });
});
