// The OAuth 2.1 authorization server and protected-resource metadata.
//
// Flow: /authorize (validate client, redirect URI, PKCE; email a 6-digit code
// to OWNER_EMAIL) -> /oauth/code (enter the code) -> consent page -> POST
// /oauth/consent (issue single-use authorization code) -> client redirect ->
// POST /token (code + PKCE -> access JWT + rotating refresh token).

import express, { type Request, type Response, type Router } from "express";
import type { OAuthMetadata, OAuthProtectedResourceMetadata } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Config } from "../config.js";
import type { Logger } from "../log.js";
import type { Store } from "../store/types.js";
import type { SendWindow } from "../store/types.js";
import {
  deriveCodeKey,
  generateSignInCode,
  hashSignInCode,
  isSignInCodeShape,
  isValidCodeChallenge,
  randomToken,
  safeEqual,
  sha256Hex,
  verifyPkce,
} from "./crypto.js";
import { CimdError, CimdResolver, parseCimdUrl } from "./cimd.js";
import { codePage, consentPage, errorPage, messagePage } from "./html.js";
import { SendError, type CodeMailer } from "./mailer.js";
import { isAllowedRedirectUri, matchRedirectUri } from "./redirect.js";
import { rateLimit } from "./ratelimit.js";
import { ACCESS_TOKEN_TTL_SEC, issueAccessToken, type SigningKeys } from "./tokens.js";

export const SCOPE = "lab";
/** Life of a pending sign-in, and so of the emailed code (and again of the consent step). */
const PENDING_TTL_MS = 10 * 60 * 1000;
/** Wrong sign-in codes allowed per pending authorization; the last one kills it. */
export const MAX_CODE_TRIES = 5;
/** Authorization code (the OAuth one, sent to the client). */
const CODE_TTL_MS = 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
const FAMILY_TTL_MS = 90 * 24 * 3600 * 1000;
const CLIENT_TTL_MS = 180 * 24 * 3600 * 1000;

export interface OAuthDeps {
  config: Config;
  store: Store;
  keys: SigningKeys;
  mailer: CodeMailer;
  cimd: CimdResolver;
  logger: Logger;
  now?: () => number;
  rateLimits?: RateLimits;
  /** Limits on sign-in emails, counted in the store across all instances. */
  sendLimits?: SendWindow[];
}

export interface RateLimits {
  /** Requests per minute per IP. */
  register: number;
  authorize: number;
  token: number;
  /** Sign-in code submissions per 15 minutes per IP (on top of MAX_CODE_TRIES per sign-in). */
  codeAttempts: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { register: 10, authorize: 30, token: 60, codeAttempts: 15 };

/** At most 3 sign-in emails per 15 minutes and 10 per day, in total (one owner). */
export const DEFAULT_SEND_LIMITS: SendWindow[] = [
  { windowMs: 15 * 60 * 1000, max: 3 },
  { windowMs: 24 * 3600 * 1000, max: 10 },
];

interface ResolvedClient {
  clientId: string;
  redirectUris: string[];
  /** What the consent page calls the app. */
  label: string;
}

class TokenError extends Error {
  constructor(
    readonly code: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

function oauthJsonError(res: Response, status: number, error: string, description: string): void {
  res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
  res.status(status).json({ error, error_description: description });
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 && v.length <= 2048 ? v : undefined;
}

function sameResource(a: string, b: string): boolean {
  return a.replace(/\/$/, "") === b.replace(/\/$/, "");
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function protectedResourceMetadata(config: Config): OAuthProtectedResourceMetadata {
  return {
    resource: config.resourceUrl,
    authorization_servers: [config.publicUrl],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Lab apps",
  };
}

export function authorizationServerMetadata(
  config: Config,
): OAuthMetadata & { authorization_response_iss_parameter_supported: boolean } {
  const base = config.publicUrl;
  return {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    jwks_uri: `${base}/jwks.json`,
    scopes_supported: [SCOPE, "offline_access"],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    // RFC 9207: redirects carry iss
    authorization_response_iss_parameter_supported: true,
  };
}

export function resourceMetadataUrl(config: Config): string {
  return `${config.publicUrl}/.well-known/oauth-protected-resource/mcp`;
}

export function createOAuthRouter(deps: OAuthDeps): Router {
  const { config, store, keys, mailer, cimd, logger } = deps;
  const now = deps.now ?? Date.now;
  const limits = deps.rateLimits ?? DEFAULT_RATE_LIMITS;
  const sendLimits = deps.sendLimits ?? DEFAULT_SEND_LIMITS;
  const perMinute = (max: number) => rateLimit({ windowMs: 60_000, max, now });
  const router = express.Router();
  const secureCookies = config.publicUrl.startsWith("https://");
  const cookieName = secureCookies ? "__Host-mcp_authz" : "mcp_authz";
  const codeKey = deriveCodeKey(keys.privateKey);

  const tooMany = (res: Response) =>
    messagePage(res, 429, "Too many sign-in attempts", "Too many sign-in attempts, try later.");
  const cannotFinish = (res: Response) =>
    errorPage(res, 400, "This sign-in can no longer be completed. Start again from Claude.");

  const log = (step: string, outcome: string, fields: Record<string, string | number | undefined> = {}) =>
    logger.event("auth", { step, outcome, ...fields });

  const cors: express.RequestHandler = (req, res, next) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version",
      "Access-Control-Max-Age": "600",
    });
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  };

  // ---- discovery ----------------------------------------------------------
  const prm = (_req: Request, res: Response) => res.json(protectedResourceMetadata(config));
  router.all(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], cors);
  router.get("/.well-known/oauth-protected-resource", prm);
  router.get("/.well-known/oauth-protected-resource/mcp", prm);
  router.all("/.well-known/oauth-authorization-server", cors);
  router.get("/.well-known/oauth-authorization-server", (_req, res) => {
    res.json(authorizationServerMetadata(config));
  });
  router.all("/jwks.json", cors);
  router.get("/jwks.json", (_req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    res.json({ keys: [keys.publicJwk] });
  });

  // ---- client registration (RFC 7591), public clients only -----------------
  router.all("/register", cors);
  router.post(
    "/register",
    perMinute(limits.register),
    express.json({ limit: "16kb" }),
    async (req, res) => {
      const body: Record<string, unknown> = req.body && typeof req.body === "object" ? req.body : {};
      const fail = (desc: string) => {
        log("register", "refused", { reason: desc });
        res.set("Cache-Control", "no-store");
        res.status(400).json({ error: "invalid_client_metadata", error_description: desc });
      };
      const uris = body.redirect_uris;
      if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) return fail("redirect_uris is required");
      if (!uris.every(isAllowedRedirectUri)) {
        res.set("Cache-Control", "no-store");
        log("register", "refused", { reason: "redirect_uri not allowed" });
        res.status(400).json({ error: "invalid_redirect_uri", error_description: "redirect_uri not allowed" });
        return;
      }
      const method = body.token_endpoint_auth_method ?? "none";
      if (method !== "none") return fail("only token_endpoint_auth_method none is supported");
      const grants = body.grant_types ?? ["authorization_code", "refresh_token"];
      if (!Array.isArray(grants) || !grants.every((g) => g === "authorization_code" || g === "refresh_token")) {
        return fail("unsupported grant_types");
      }
      const responseTypes = body.response_types ?? ["code"];
      if (!Array.isArray(responseTypes) || !responseTypes.every((t) => t === "code")) {
        return fail("unsupported response_types");
      }
      const clientName = typeof body.client_name === "string" ? body.client_name.slice(0, 100) : undefined;
      const issuedAt = now();
      const clientId = `dcr_${randomToken(24)}`;
      await store.putClient({
        clientId,
        redirectUris: uris as string[],
        clientName,
        createdAt: issuedAt,
        expiresAt: issuedAt + CLIENT_TTL_MS,
      });
      log("register", "ok", { client_id: clientId });
      res.set("Cache-Control", "no-store");
      res.status(201).json({
        client_id: clientId,
        client_id_issued_at: Math.floor(issuedAt / 1000),
        redirect_uris: uris,
        token_endpoint_auth_method: "none",
        grant_types: grants,
        response_types: ["code"],
        ...(clientName ? { client_name: clientName } : {}),
      });
    },
  );

  async function resolveClient(clientId: string): Promise<ResolvedClient | null> {
    if (parseCimdUrl(clientId)) {
      const c = await cimd.resolve(clientId); // throws CimdError
      return { clientId, redirectUris: c.redirectUris, label: new URL(clientId).hostname };
    }
    if (!/^dcr_[A-Za-z0-9_-]{32}$/.test(clientId)) return null;
    const c = await store.getClient(clientId, now());
    if (!c) return null;
    const name = c.clientName ? `${c.clientName} (name given by the app itself)` : "An app";
    return { clientId, redirectUris: c.redirectUris, label: name };
  }

  function redirectWith(res: Response, redirectUri: string, params: Record<string, string | undefined>): void {
    const url = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
    url.searchParams.set("iss", config.publicUrl);
    res.set("Cache-Control", "no-store");
    res.redirect(302, url.toString());
  }

  // ---- authorization endpoint --------------------------------------------
  router.get("/authorize", perMinute(limits.authorize), async (req, res) => {
    const q = req.query as Record<string, unknown>;
    const clientId = str(q.client_id);
    const redirectUri = str(q.redirect_uri);
    if (!clientId || !redirectUri) {
      log("authorize", "refused", { reason: "missing client_id or redirect_uri" });
      return errorPage(res, 400, "This sign-in link is not valid.");
    }
    let client: ResolvedClient | null;
    try {
      client = await resolveClient(clientId);
    } catch (err) {
      log("authorize", "refused", { client_id: clientId, reason: err instanceof CimdError ? err.message : "client lookup failed" });
      return errorPage(res, 400, "This app could not be identified.");
    }
    if (!client) {
      log("authorize", "refused", { reason: "unknown client" });
      return errorPage(res, 400, "This app is not registered.");
    }
    if (!matchRedirectUri(redirectUri, client.redirectUris)) {
      log("authorize", "refused", { client_id: clientId, reason: "redirect_uri mismatch" });
      return errorPage(res, 400, "This sign-in link has a return address that is not allowed.");
    }
    // From here on errors go back to the (validated) redirect URI.
    const state = str(q.state);
    const back = (error: string, description: string) => {
      log("authorize", "refused", { client_id: clientId, reason: description });
      redirectWith(res, redirectUri, { error, error_description: description, state });
    };
    if (q.response_type !== "code") return back("unsupported_response_type", "response_type must be code");
    const challenge = str(q.code_challenge);
    if (!challenge) return back("invalid_request", "code_challenge is required");
    if (q.code_challenge_method !== "S256") return back("invalid_request", "code_challenge_method must be S256");
    if (!isValidCodeChallenge(challenge)) return back("invalid_request", "code_challenge is malformed");
    const resource = str(q.resource);
    if (resource !== undefined && !sameResource(resource, config.resourceUrl)) {
      return back("invalid_target", "resource is not this server");
    }

    // Nothing to send with: say so plainly and send nothing.
    if (!mailer.available()) {
      log("authorize", "refused", { client_id: clientId, reason: "sign-in not configured" });
      return messagePage(
        res,
        503,
        "Sign-in is not available yet",
        "Sign-in is not available yet: the owner has not finished setting up this server.",
      );
    }
    // One owner: the send limit is global, checked and counted before sending
    // (a failed send still counts), so /authorize cannot become a mail bomb.
    if (!(await store.reserveSend(sendLimits, now()))) {
      log("send_rate_limited", "refused", { client_id: clientId });
      res.set("Retry-After", "900");
      return tooMany(res);
    }

    const pendingId = randomToken();
    const browserBinding = randomToken();
    const code = generateSignInCode();
    await store.putPending(pendingId, {
      stage: "code",
      clientId,
      redirectUri,
      codeChallenge: challenge,
      state,
      scope: SCOPE,
      bindingHash: sha256Hex(browserBinding),
      codeHash: hashSignInCode(codeKey, pendingId, code),
      failedTries: 0,
      expiresAt: now() + PENDING_TTL_MS,
    });
    try {
      // The recipient is fixed inside the mailer (OWNER_EMAIL); only the code
      // and the validated redirect host go into the message.
      await mailer.sendCode({ code, redirectHost: new URL(redirectUri).host });
    } catch (err) {
      await store.consumePending(pendingId, now()).catch(() => null);
      log("code_send_failed", "error", {
        client_id: clientId,
        smtp_class: err instanceof SendError ? err.smtpClass : "none",
      });
      return messagePage(
        res,
        502,
        "Could not send the sign-in code",
        "The sign-in email could not be sent. Try again in a few minutes.",
      );
    }
    res.cookie(cookieName, browserBinding, {
      httpOnly: true,
      secure: secureCookies,
      sameSite: "lax",
      path: "/",
      maxAge: PENDING_TTL_MS,
    });
    log("code_sent", "ok", { client_id: clientId });
    res.set("Cache-Control", "no-store");
    res.redirect(302, `${config.publicUrl}/oauth/code?p=${encodeURIComponent(pendingId)}`);
  });

  // The flow must finish in the browser that started it (defeats sending a
  // victim a half-finished sign-in link).
  function bindingOk(req: Request, expectedHash: string): boolean {
    const cookie = parseCookies(req.headers.cookie)[cookieName];
    return !!cookie && safeEqual(sha256Hex(cookie), expectedHash);
  }

  async function appLabelFor(clientId: string): Promise<string> {
    try {
      return (await resolveClient(clientId))?.label ?? "An app";
    } catch {
      return "An app"; // label only
    }
  }

  // ---- sign-in code -------------------------------------------------------
  router.get("/oauth/code", perMinute(limits.authorize), async (req, res) => {
    const pendingId = str((req.query as Record<string, unknown>).p);
    const pending = pendingId ? await store.getPending(pendingId, now()) : null;
    if (!pendingId || !pending || pending.stage !== "code" || !bindingOk(req, pending.bindingHash)) {
      log("code_page", "refused", { reason: "unknown, expired or other browser" });
      return cannotFinish(res);
    }
    codePage(res, { pendingId, redirectHost: new URL(pending.redirectUri).host });
  });

  router.post(
    "/oauth/code",
    rateLimit({ windowMs: 15 * 60_000, max: limits.codeAttempts, now, onLimit: tooMany }),
    express.urlencoded({ extended: false, limit: "4kb" }),
    async (req, res) => {
      const pendingId = str(req.body?.pending_id);
      const raw = req.body?.code;
      const presented = typeof raw === "string" ? raw.replace(/\s+/g, "") : "";
      if (!pendingId) return cannotFinish(res);
      const t = now();
      const result = await store.attemptCode(
        pendingId,
        (rec) => {
          if (!bindingOk(req, rec.bindingHash)) return "reject";
          const shaped = isSignInCodeShape(presented);
          // always compute and compare, so timing does not reveal the shape check
          const match = safeEqual(hashSignInCode(codeKey, pendingId, shaped ? presented : "------"), rec.codeHash ?? "");
          return shaped && match ? "ok" : "wrong";
        },
        { maxTries: MAX_CODE_TRIES, consentTtlMs: PENDING_TTL_MS },
        t,
      );
      switch (result.status) {
        case "ok": {
          const pending = result.pending;
          const target = new URL(pending.redirectUri);
          log("code_ok", "ok", { client_id: pending.clientId });
          return consentPage(res, {
            consentId: pendingId,
            appLabel: await appLabelFor(pending.clientId),
            redirectHost: target.host,
            loopback: target.protocol === "http:",
            formTarget: target.origin,
          });
        }
        case "wrong": {
          log("code_wrong", "refused", { tries_left: result.triesLeft });
          const pending = await store.getPending(pendingId, t);
          return codePage(res, {
            pendingId,
            redirectHost: pending ? new URL(pending.redirectUri).host : "",
            error: `That code is not correct. ${result.triesLeft} ${result.triesLeft === 1 ? "try" : "tries"} left.`,
            status: 400,
          });
        }
        case "locked":
          log("code_locked", "refused", {});
          return cannotFinish(res);
        case "rejected":
          log("code_wrong", "refused", { reason: "other browser" });
          return cannotFinish(res);
        default:
          log("code_wrong", "refused", { reason: "unknown or expired sign-in" });
          return cannotFinish(res);
      }
    },
  );

  // ---- consent ------------------------------------------------------------
  router.post(
    "/oauth/consent",
    perMinute(limits.authorize),
    express.urlencoded({ extended: false, limit: "4kb" }),
    async (req, res) => {
      const consentId = str(req.body?.consent_id);
      const t = now();
      const pending = consentId ? await store.consumePending(consentId, t) : null;
      if (!pending || pending.stage !== "consent" || !bindingOk(req, pending.bindingHash)) {
        log("consent", "refused", { reason: "unknown or expired consent" });
        return cannotFinish(res);
      }
      res.clearCookie(cookieName, { path: "/", secure: secureCookies, httpOnly: true, sameSite: "lax" });
      if (req.body?.decision !== "allow") {
        log("consent", "denied", { client_id: pending.clientId });
        return redirectWith(res, pending.redirectUri, { error: "access_denied", state: pending.state });
      }
      const code = randomToken();
      await store.putCode(sha256Hex(code), {
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        codeChallenge: pending.codeChallenge,
        email: config.ownerEmail,
        scope: pending.scope,
        used: false,
        expiresAt: t + CODE_TTL_MS,
      });
      log("consent", "code_issued", { client_id: pending.clientId, email: config.ownerEmail });
      redirectWith(res, pending.redirectUri, { code, state: pending.state });
    },
  );

  // ---- token endpoint -----------------------------------------------------
  async function tokenResponse(email: string, clientId: string, familyId: string, scope: string, refreshToken: string) {
    const accessToken = await issueAccessToken(keys, {
      issuer: config.publicUrl,
      audience: config.resourceUrl,
      now: now(),
      email,
      clientId,
      familyId,
      scope,
    });
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SEC,
      refresh_token: refreshToken,
      scope,
    };
  }

  async function grantAuthorizationCode(body: Record<string, unknown>) {
    const code = str(body.code);
    const clientId = str(body.client_id);
    const redirectUri = str(body.redirect_uri);
    const verifier = str(body.code_verifier);
    if (!code || !clientId || !redirectUri || !verifier) {
      throw new TokenError("invalid_request", "code, client_id, redirect_uri and code_verifier are required");
    }
    const resource = str(body.resource);
    if (resource !== undefined && !sameResource(resource, config.resourceUrl)) {
      throw new TokenError("invalid_target", "resource is not this server");
    }
    const t = now();
    const familyId = randomToken(16);
    const result = await store.redeemCode(
      sha256Hex(code),
      (c) => c.clientId === clientId && c.redirectUri === redirectUri && verifyPkce(verifier, c.codeChallenge),
      { id: familyId, expiresAt: t + FAMILY_TTL_MS },
      t,
    );
    if (result.status === "replayed") {
      log("token", "refused", { grant_type: "authorization_code", client_id: clientId, reason: "code replayed; family revoked" });
      throw new TokenError("invalid_grant", "authorization code is invalid");
    }
    if (result.status !== "ok") throw new TokenError("invalid_grant", "authorization code is invalid");
    const { email, scope } = result.code;
    if (email !== config.ownerEmail) {
      await store.revokeFamily(familyId);
      throw new TokenError("invalid_grant", "account is no longer allowed");
    }
    const refreshToken = randomToken();
    await store.putRefresh(sha256Hex(refreshToken), {
      familyId,
      clientId,
      email,
      scope,
      used: false,
      familyExpiresAt: t + FAMILY_TTL_MS,
      expiresAt: t + REFRESH_TTL_MS,
    });
    log("token", "ok", { grant_type: "authorization_code", client_id: clientId, email });
    return tokenResponse(email, clientId, familyId, scope, refreshToken);
  }

  async function grantRefresh(body: Record<string, unknown>) {
    const presented = str(body.refresh_token);
    const clientId = str(body.client_id);
    if (!presented || !clientId) throw new TokenError("invalid_request", "refresh_token and client_id are required");
    const resource = str(body.resource);
    if (resource !== undefined && !sameResource(resource, config.resourceUrl)) {
      throw new TokenError("invalid_target", "resource is not this server");
    }
    const next = randomToken();
    const result = await store.rotateRefresh(sha256Hex(presented), clientId, sha256Hex(next), REFRESH_TTL_MS, now());
    if (result.status === "reused") {
      log("token", "refused", { grant_type: "refresh_token", client_id: clientId, reason: "refresh token reused; family revoked" });
      throw new TokenError("invalid_grant", "refresh token is invalid");
    }
    if (result.status !== "ok") throw new TokenError("invalid_grant", "refresh token is invalid");
    const { email, familyId, scope } = result.next;
    if (email !== config.ownerEmail) {
      await store.revokeFamily(familyId);
      throw new TokenError("invalid_grant", "account is no longer allowed");
    }
    log("token", "ok", { grant_type: "refresh_token", client_id: clientId, email });
    return tokenResponse(email, clientId, familyId, scope, next);
  }

  router.all("/token", cors);
  router.post(
    "/token",
    perMinute(limits.token),
    express.urlencoded({ extended: false, limit: "8kb" }),
    async (req, res) => {
      if (!req.is("application/x-www-form-urlencoded")) {
        return oauthJsonError(res, 400, "invalid_request", "use application/x-www-form-urlencoded");
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        if (req.headers.authorization) {
          throw new TokenError("invalid_client", "only public clients are supported", 401);
        }
        const grant = body.grant_type;
        const out =
          grant === "authorization_code"
            ? await grantAuthorizationCode(body)
            : grant === "refresh_token"
              ? await grantRefresh(body)
              : (() => {
                  throw new TokenError("unsupported_grant_type", "grant_type not supported");
                })();
        res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
        res.json(out);
      } catch (err) {
        if (err instanceof TokenError) {
          if (err.code !== "invalid_grant") {
            log("token", "refused", { client_id: str(body.client_id), reason: err.description });
          }
          return oauthJsonError(res, err.status, err.code, err.description);
        }
        log("token", "error", { reason: err instanceof Error ? err.name : "unknown" });
        return oauthJsonError(res, 500, "server_error", "internal error");
      }
    },
  );

  return router;
}
