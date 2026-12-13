// Wires the HTTP app: OAuth endpoints, discovery metadata, and /mcp behind a
// bearer-token check.

import express, { type ErrorRequestHandler } from "express";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { Config } from "./config.js";
import type { Logger } from "./log.js";
import type { SendWindow, Store } from "./store/types.js";
import type { CodeMailer } from "./oauth/mailer.js";
import { CimdResolver } from "./oauth/cimd.js";
import { createOAuthRouter, resourceMetadataUrl, SCOPE, type RateLimits } from "./oauth/server.js";
import { verifyAccessToken, type SigningKeys } from "./oauth/tokens.js";
import { mcpHandler, type ToolDeps } from "./mcp.js";

export interface AppDeps {
  config: Config;
  store: Store;
  keys: SigningKeys;
  mailer: CodeMailer;
  tools: ToolDeps;
  logger: Logger;
  cimd?: CimdResolver;
  now?: () => number;
  rateLimits?: RateLimits;
  sendLimits?: SendWindow[];
}

export function createVerifier(deps: Pick<AppDeps, "config" | "store" | "keys" | "now">): OAuthTokenVerifier {
  const now = deps.now ?? Date.now;
  return {
    async verifyAccessToken(token) {
      let claims;
      try {
        claims = await verifyAccessToken(deps.keys, token, {
          issuer: deps.config.publicUrl,
          audience: deps.config.resourceUrl,
          now: now(),
        });
      } catch {
        throw new InvalidTokenError("Invalid or expired access token");
      }
      if (claims.email !== deps.config.ownerEmail) throw new InvalidTokenError("Account is no longer allowed");
      const family = await deps.store.getFamily(claims.familyId, now());
      if (!family || family.revoked) throw new InvalidTokenError("Access token has been revoked");
      return {
        token,
        clientId: claims.clientId,
        scopes: claims.scope.split(" "),
        expiresAt: claims.expiresAt,
        resource: new URL(deps.config.resourceUrl),
        extra: { email: claims.email },
      };
    },
  };
}

export function createApp(deps: AppDeps): express.Express {
  const { config, logger } = deps;
  const app = express();
  app.disable("x-powered-by");
  // Cloud Run's front end appends the client address to X-Forwarded-For.
  app.set("trust proxy", 1);

  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    if (config.publicUrl.startsWith("https://")) {
      res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });

  app.get("/healthz", (_req, res) => {
    res.type("text/plain").send("ok");
  });

  app.use(
    createOAuthRouter({
      config,
      store: deps.store,
      keys: deps.keys,
      mailer: deps.mailer,
      cimd: deps.cimd ?? new CimdResolver(),
      logger,
      now: deps.now,
      rateLimits: deps.rateLimits,
      sendLimits: deps.sendLimits,
    }),
  );

  // ---- MCP endpoint -------------------------------------------------------
  app.use("/mcp", (req, res, next) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
      "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
      "Access-Control-Max-Age": "600",
    });
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  const bearer = requireBearerAuth({
    verifier: createVerifier(deps),
    requiredScopes: [SCOPE],
    resourceMetadataUrl: resourceMetadataUrl(config),
  });
  app.post("/mcp", bearer, express.json({ limit: "256kb" }), mcpHandler(deps.tools, logger));
  app.all("/mcp", bearer, (_req, res) => {
    // Stateless server: no standalone SSE stream and no sessions to delete.
    res.set("Allow", "POST");
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) logger.event("http", { outcome: "error", error: err instanceof Error ? err.name : "unknown" });
    if (res.headersSent) return;
    res.set("Cache-Control", "no-store");
    res.status(status).json({ error: status === 500 ? "server_error" : "invalid_request" });
  };
  app.use(onError);
  return app;
}
