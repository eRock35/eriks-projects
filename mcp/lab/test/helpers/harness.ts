// Starts the real app on a random local port with fake Lab apps, a fake
// SMTP server (STARTTLS, AUTH checked, messages captured) and the in-memory
// store, and offers a scripted "browser" that walks the sign-in: /authorize ->
// code page (code read from the captured email) -> consent. Used by the e2e
// tests and `npm run inspect`.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { createLogger } from "../../src/log.js";
import { CimdResolver } from "../../src/oauth/cimd.js";
import type { SmallFetch } from "../../src/oauth/netguard.js";
import { createCodeMailer } from "../../src/oauth/mailer.js";
import type { RateLimits } from "../../src/oauth/server.js";
import { loadSigningKey, type SigningKeys } from "../../src/oauth/tokens.js";
import { MemoryStore } from "../../src/store/memory.js";
import type { SendWindow } from "../../src/store/types.js";
import { SourceClient } from "../../src/sources.js";
import { startFakeApps, TRIP_TOKEN, type FakeApps } from "./fake-apps.js";
import { startFakeSmtp, type FakeSmtp } from "./fake-smtp.js";
import { TEST_SMTP_CERT } from "./smtp-test-cert.js";

export const OWNER = "owner@example.com";
export const CIMD_URL = "https://client.example.com/oauth/client-metadata.json";

/** Limits high enough that ordinary tests never hit them. */
export const LOOSE_RATE_LIMITS: RateLimits = { register: 1000, authorize: 1000, token: 1000, codeAttempts: 1000 };
export const LOOSE_SEND_LIMITS: SendWindow[] = [{ windowMs: 60_000, max: 1000 }];

export interface HarnessOptions {
  /** false: no SMTP password (sign-in is not available). */
  smtpPassword?: boolean;
  /** false: no TRIP_TOKEN (the trip tools say how to connect Trip Planner). */
  tripToken?: boolean;
  /** false: the fake SMTP server does not offer STARTTLS. */
  starttls?: boolean;
  /** Default: loose limits. Pass DEFAULT_SEND_LIMITS to test the real ones. */
  sendLimits?: SendWindow[];
  rateLimits?: RateLimits;
}

export interface Harness {
  baseUrl: string;
  mcpUrl: string;
  config: Config;
  keys: SigningKeys;
  store: MemoryStore;
  apps: FakeApps;
  smtp: FakeSmtp;
  logs: string[];
  /** Every request the app saw: path and the X-Serverless-Authorization header (for the live-check test). */
  requests: { path: string; serverlessAuth: string | undefined }[];
  /** Every secret value seen during the run (tokens, codes, code hashes); the log test checks none was logged. */
  secrets: Set<string>;
  setNow(ms: number | null): void;
  close(): Promise<void>;
}

export async function startHarness(opts: HarnessOptions = {}): Promise<Harness> {
  const apps = await startFakeApps();
  const smtpPass = "test-app-specific-password";
  const password = opts.smtpPassword === false ? undefined : smtpPass;
  const smtp = await startFakeSmtp({ user: OWNER, pass: smtpPass, starttls: opts.starttls });
  const logs: string[] = [];
  const secrets = new Set<string>();
  const store = new MemoryStore();
  // remember every stored code hash so the log test can look for it
  const putPending = store.putPending.bind(store);
  store.putPending = async (id, rec) => {
    if (rec.codeHash) secrets.add(rec.codeHash);
    return putPending(id, rec);
  };
  const pem = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const keys = await loadSigningKey(pem);

  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const config: Config = {
    publicUrl: baseUrl,
    resourceUrl: `${baseUrl}/mcp`,
    ownerEmail: OWNER,
    signingKey: pem,
    smtp: { host: "127.0.0.1", port: smtp.port, user: OWNER, password },
    sources: {
      lab: apps.origin,
      trip: apps.origin,
      football: apps.origin,
      beer: apps.origin,
      friction: apps.origin,
      tripToken: opts.tripToken === false ? undefined : TRIP_TOKEN,
    },
    store: "memory",
    firestoreDatabase: undefined,
    collectionPrefix: "labmcp_",
    googleCloudProject: undefined,
    port: 0,
  };

  // CIMD documents are served by a fake fetcher (no network in tests).
  const cimdFetch: SmallFetch = async (url) => {
    if (url.toString() === CIMD_URL) {
      return {
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          client_id: CIMD_URL,
          client_name: "Example CIMD client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "http://127.0.0.1/callback"],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      };
    }
    return { status: 404, contentType: "text/plain", body: "" };
  };

  let fixedNow: number | null = null;
  const now = () => fixedNow ?? Date.now();
  const app = createApp({
    config,
    store,
    keys,
    // the live config object, so tests can point SMTP elsewhere mid-run
    mailer: createCodeMailer(config.smtp, OWNER, { tlsOverride: { ca: TEST_SMTP_CERT } }),
    tools: { sources: config.sources, client: new SourceClient() },
    logger: createLogger((line) => logs.push(line)),
    cimd: new CimdResolver(cimdFetch),
    now,
    rateLimits: opts.rateLimits ?? LOOSE_RATE_LIMITS,
    sendLimits: opts.sendLimits ?? LOOSE_SEND_LIMITS,
  });
  const requests: Harness["requests"] = [];
  server.on("request", (req: http.IncomingMessage) => {
    const xsa = req.headers["x-serverless-authorization"];
    requests.push({ path: (req.url ?? "").split("?")[0] ?? "", serverlessAuth: Array.isArray(xsa) ? xsa[0] : xsa });
  });
  server.on("request", app);

  for (const s of [smtpPass, TRIP_TOKEN, pem]) secrets.add(s);
  return {
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    config,
    keys,
    store,
    apps,
    smtp,
    logs,
    requests,
    secrets,
    setNow: (ms) => {
      fixedNow = ms;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await smtp.close();
      await apps.close();
    },
  };
}

export type StartResult =
  | { kind: "code"; pendingId: string; codeUrl: URL }
  | { kind: "redirect"; location: URL }
  | { kind: "page"; status: number; body: string };

/** A tiny cookie-keeping browser for the sign-in pages. */
export class Browser {
  private cookies = new Map<string, string>();
  lastStatus = 0;
  lastBody = "";

  async get(url: string, headers?: Record<string, string>): Promise<Response> {
    return this.request(url, { method: "GET", headers });
  }

  async request(url: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    const host = new URL(url).host;
    const jar = this.cookies.get(host);
    if (jar) headers.set("cookie", jar);
    const res = await fetch(url, { ...init, headers, redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      if (!pair) continue;
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(c)) this.cookies.delete(host);
      else this.cookies.set(host, pair);
    }
    return res;
  }

  private async page(res: Response): Promise<{ kind: "page"; status: number; body: string }> {
    this.lastStatus = res.status;
    this.lastBody = await res.text();
    return { kind: "page", status: res.status, body: this.lastBody };
  }

  /** GET /authorize: lands on the code page, is sent back to the client (error), or stops at a page. */
  async start(authorizeUrl: string, h: Harness, headers?: Record<string, string>): Promise<StartResult> {
    const res = await this.get(authorizeUrl, headers);
    if (res.status !== 302) return this.page(res);
    await res.arrayBuffer();
    const location = new URL(res.headers.get("location") ?? "", authorizeUrl);
    if (location.origin !== h.baseUrl) return { kind: "redirect", location };
    const page = await this.get(location.toString());
    this.lastStatus = page.status;
    this.lastBody = await page.text();
    if (page.status !== 200) return { kind: "page", status: page.status, body: this.lastBody };
    return { kind: "code", pendingId: location.searchParams.get("p") ?? "", codeUrl: location };
  }

  /** POST the sign-in code. Returns the consent id when the consent page appears. */
  async submitCode(h: Harness, pendingId: string, code: string, extra: Record<string, string> = {}): Promise<string | null> {
    const res = await this.request(`${h.baseUrl}/oauth/code`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...extra, pending_id: pendingId, code }).toString(),
    });
    await this.page(res);
    const m = /name="consent_id" value="([^"]+)"/.exec(this.lastBody);
    return res.status === 200 && m ? (m[1] as string) : null;
  }

  /** Press Allow or Deny. Returns the client redirect, or null when a page was shown. */
  async consent(h: Harness, consentId: string, decision: "allow" | "deny"): Promise<URL | null> {
    const post = await this.request(`${h.baseUrl}/oauth/consent`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ consent_id: consentId, decision }).toString(),
    });
    this.lastStatus = post.status;
    if (post.status !== 302) {
      this.lastBody = await post.text();
      return null;
    }
    await post.arrayBuffer();
    return new URL(post.headers.get("location") ?? "");
  }

  /**
   * The whole sign-in: /authorize, the code from the captured email, consent.
   * Returns the client's redirect (code or error), or null when the flow
   * stopped at an HTML page (lastStatus/lastBody tell why).
   */
  async authorize(authorizeUrl: string, h: Harness, decision: "allow" | "deny" = "allow"): Promise<URL | null> {
    const started = await this.start(authorizeUrl, h);
    if (started.kind === "redirect") return started.location;
    if (started.kind === "page") return null;
    const code = h.smtp.lastCode();
    h.secrets.add(code);
    const consentId = await this.submitCode(h, started.pendingId, code);
    if (!consentId) return null;
    return this.consent(h, consentId, decision);
  }
}

/** OAuthClientProvider for the SDK's MCP client, kept in memory. */
export class TestOAuthProvider implements OAuthClientProvider {
  info: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = "";
  authorizationUrl: URL | undefined;
  clientMetadataUrl?: string;

  constructor(
    readonly redirectUrl: string,
    opts: { clientMetadataUrl?: string } = {},
  ) {
    this.clientMetadataUrl = opts.clientMetadataUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Test client",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation() {
    return this.info;
  }
  saveClientInformation(info: OAuthClientInformationMixed) {
    this.info = info;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(v: string) {
    this.verifier = v;
  }
  codeVerifier() {
    return this.verifier;
  }
}
