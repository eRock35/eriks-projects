// End to end: the sign-in email's guard rails. Send limits (3 per 15 minutes,
// 10 per day, counted in the store even when SMTP fails), SMTP down or slow,
// no STARTTLS, no password configured, and the per-IP code attempt limit.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { Browser, LOOSE_RATE_LIMITS, startHarness, type Harness } from "./helpers/harness.js";
import { DEFAULT_SEND_LIMITS } from "../src/oauth/server.js";
import { createCodeMailer, SendError } from "../src/oauth/mailer.js";
import { pkceChallenge, randomToken } from "../src/oauth/crypto.js";

const LOOPBACK = "http://localhost:5555/callback";

async function registerClient(h: Harness): Promise<string> {
  const res = await fetch(`${h.baseUrl}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [LOOPBACK], token_endpoint_auth_method: "none" }),
  });
  return ((await res.json()) as { client_id: string }).client_id;
}

function authorizeUrl(h: Harness, clientId: string): string {
  const u = new URL(`${h.baseUrl}/authorize`);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: LOOPBACK,
    code_challenge: pkceChallenge(randomToken(48)),
    code_challenge_method: "S256",
    state: "s",
  }).toString();
  return u.toString();
}

/** One /authorize in a fresh browser: "code" when the code page was reached, else the page's status. */
async function attempt(h: Harness, clientId: string): Promise<{ result: "code" | number; body: string; ms: number }> {
  const browser = new Browser();
  const t0 = Date.now();
  const started = await browser.start(authorizeUrl(h, clientId), h);
  const ms = Date.now() - t0;
  if (started.kind === "code") return { result: "code", body: browser.lastBody, ms };
  if (started.kind === "page") return { result: started.status, body: started.body, ms };
  throw new Error("unexpected redirect to the client");
}

function events(h: Harness, step: string) {
  return h.logs.map((l) => JSON.parse(l)).filter((e) => e.event === "auth" && e.step === step);
}

async function closedPort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

/** Accepts TCP connections and never says anything (an SMTP server that hangs). */
async function silentServer(): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const s = net.createServer((sock) => {
    sockets.add(sock);
    sock.on("error", () => {});
    sock.on("close", () => sockets.delete(sock));
  });
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  return {
    port: (s.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const sock of sockets) sock.destroy();
        s.close(() => resolve());
      }),
  };
}

describe("sign-in: send limits (3 per 15 minutes, 10 per day, global)", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness({ sendLimits: DEFAULT_SEND_LIMITS });
  });
  after(async () => {
    h.setNow(null);
    await h.close();
  });

  it("allows 3 per 15 minutes and 10 per day, then a plain 'try later' page without sending", async () => {
    const clientId = await registerClient(h);
    const t0 = Date.now();
    const at = async (offsetMs: number, expect: ("code" | number)[]) => {
      h.setNow(t0 + offsetMs);
      for (const want of expect) {
        const before = h.smtp.messages.length;
        const r = await attempt(h, clientId);
        assert.equal(r.result, want, `at +${offsetMs} ms`);
        if (want === 429) {
          assert.match(r.body, /Too many sign-in attempts, try later/);
          assert.equal(h.smtp.messages.length, before, "nothing sent when limited");
        } else {
          assert.equal(h.smtp.messages.length, before + 1);
        }
      }
    };
    const W = 15 * 60 * 1000 + 1000;
    await at(0, ["code", "code", "code", 429, 429]);
    await at(W, ["code", "code", "code", 429]);
    await at(2 * W, ["code", "code", "code", 429]);
    await at(3 * W, ["code", 429], ); // 10th of the day, then the daily limit
    await at(4 * W, [429]);
    await at(8 * W, [429]);
    await at(24 * 3600 * 1000 + 1000, ["code"]);
    assert.equal(h.smtp.messages.length, 11);
    assert.ok(events(h, "send_rate_limited").length >= 6);
  });
});

describe("sign-in: SMTP failures", () => {
  let h: Harness;
  let silent: { port: number; close(): Promise<void> };
  before(async () => {
    h = await startHarness({ sendLimits: DEFAULT_SEND_LIMITS });
    silent = await silentServer();
  });
  after(async () => {
    await silent.close();
    await h.close();
  });

  it("SMTP down: a friendly page, fast; failed sends still count against the limit", async () => {
    const clientId = await registerClient(h);
    const realPort = h.config.smtp.port;
    h.config.smtp.port = await closedPort();
    try {
      for (let i = 0; i < 3; i++) {
        const r = await attempt(h, clientId);
        assert.equal(r.result, 502);
        assert.match(r.body, /could not be sent/);
        assert.ok(r.ms < 9000, `answered in ${r.ms} ms`);
      }
      const limited = await attempt(h, clientId);
      assert.equal(limited.result, 429, "the three failed sends were counted");
    } finally {
      h.config.smtp.port = realPort;
    }
    assert.equal((await attempt(h, clientId)).result, 429, "still counted after SMTP is back");
    assert.equal(h.smtp.messages.length, 0);
    assert.equal(h.store.pending.size, 0, "failed sign-ins leave no pending authorization");
    const failed = events(h, "code_send_failed");
    assert.equal(failed.length, 3);
    for (const e of failed) {
      assert.equal(e.smtp_class, "none");
      assert.equal(e.severity, "ERROR");
    }
  });

  it("an SMTP server that never answers: the page comes back after one 9.5 s attempt, with no second try", async () => {
    h.store.sends = []; // fresh window for this test
    const clientId = await registerClient(h);
    const realPort = h.config.smtp.port;
    h.config.smtp.port = silent.port;
    try {
      const r = await attempt(h, clientId);
      assert.equal(r.result, 502);
      assert.ok(r.ms >= 9000 && r.ms < 11000, `answered in ${r.ms} ms`);
    } finally {
      h.config.smtp.port = realPort;
    }
  });

  it("an SMTP refusal is logged by its code class only", async () => {
    h.store.sends = [];
    const clientId = await registerClient(h);
    h.smtp.rejectDataWith = 550;
    try {
      assert.equal((await attempt(h, clientId)).result, 502);
    } finally {
      h.smtp.rejectDataWith = null;
    }
    const last = events(h, "code_send_failed").at(-1);
    assert.equal(last?.smtp_class, "5xx");
    assert.deepEqual(
      Object.keys(last ?? {}).sort(),
      ["client_id", "event", "outcome", "severity", "smtp_class", "step", "time"],
      "nothing else about the failure is logged",
    );
  });

  it("logs no code, code hash or email body", () => {
    const logText = h.logs.join("\n");
    for (const s of h.secrets) if (s) assert.ok(!logText.includes(s));
  });
});

describe("sign-in: no STARTTLS offered", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness({ starttls: false });
  });
  after(async () => {
    await h.close();
  });

  it("refuses to authenticate or send in clear text", async () => {
    const clientId = await registerClient(h);
    const r = await attempt(h, clientId);
    assert.equal(r.result, 502);
    assert.equal(h.smtp.authAttempts, 0, "no AUTH without TLS");
    assert.equal(h.smtp.messages.length, 0, "nothing sent");
    assert.equal(events(h, "code_send_failed").length, 1);
  });
});

describe("sign-in: certificate checks", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness();
  });
  after(async () => {
    await h.close();
  });

  it("the production TLS settings refuse a certificate nobody vouches for (before AUTH)", async () => {
    const mailer = createCodeMailer(h.config.smtp, h.config.ownerEmail); // no test CA
    await assert.rejects(mailer.sendCode({ code: "123456", redirectHost: "claude.ai" }), SendError);
    assert.equal(h.smtp.authAttempts, 0);
    assert.equal(h.smtp.messages.length, 0);
  });
});

describe("sign-in: no SMTP password configured", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness({ smtpPassword: false });
  });
  after(async () => {
    await h.close();
  });

  it("answers 'sign-in is not available yet' and sends nothing", async () => {
    const clientId = await registerClient(h);
    const r = await attempt(h, clientId);
    assert.equal(r.result, 503);
    assert.match(r.body, /Sign-in is not available yet/);
    assert.equal(h.smtp.messages.length, 0);
    assert.equal(h.smtp.authAttempts, 0);
    assert.equal(h.store.pending.size, 0);
    assert.deepEqual(h.store.sends, [], "nothing counted either");
  });
});

describe("sign-in: per-IP code attempt limit", () => {
  let h: Harness;
  before(async () => {
    h = await startHarness({ rateLimits: { ...LOOSE_RATE_LIMITS, codeAttempts: 3 } });
  });
  after(async () => {
    await h.close();
  });

  it("limits code submissions per IP on top of the 5 tries per sign-in", async () => {
    const clientId = await registerClient(h);
    const browser = new Browser();
    const started = await browser.start(authorizeUrl(h, clientId), h);
    assert.ok(started.kind === "code");
    const code = h.smtp.lastCode();
    h.secrets.add(code);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) assert.equal(await browser.submitCode(h, started.pendingId, wrong), null);
    assert.equal(await browser.submitCode(h, started.pendingId, code), null, "limited even with the right code");
    assert.equal(browser.lastStatus, 429);
    assert.match(browser.lastBody, /Too many sign-in attempts, try later/);
    assert.equal((await h.store.getPending(started.pendingId, Date.now()))?.failedTries, 3, "the limited try was not judged");
  });
});
