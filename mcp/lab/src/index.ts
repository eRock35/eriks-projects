import { createApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { createLogger } from "./log.js";
import { createCodeMailer } from "./oauth/mailer.js";
import { loadSigningKey } from "./oauth/tokens.js";
import { SourceClient } from "./sources.js";
import { FirestoreStore } from "./store/firestore.js";
import { MemoryStore } from "./store/memory.js";

async function main(): Promise<void> {
  const logger = createLogger();
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    // Refuse to start: the server must never run without its access controls.
    const message = err instanceof ConfigError ? err.message : "invalid configuration";
    logger.event("startup", { outcome: "error", error: message });
    process.exit(1);
  }
  const keys = await loadSigningKey(config.signingKey).catch((err: Error) => {
    logger.event("startup", { outcome: "error", error: err.message });
    process.exit(1);
  });
  const store =
    config.store === "memory"
      ? new MemoryStore()
      : new FirestoreStore({
          projectId: config.googleCloudProject,
          databaseId: config.firestoreDatabase,
          prefix: config.collectionPrefix,
        });

  const app = createApp({
    config,
    store,
    keys,
    mailer: createCodeMailer(config.smtp, config.ownerEmail),
    tools: { sources: config.sources, client: new SourceClient() },
    logger,
  });
  const server = app.listen(config.port, () => {
    logger.event("startup", {
      outcome: "ok",
      port: config.port,
      store: config.store,
      trip_connected: config.sources.tripToken !== undefined,
      sign_in_available: config.smtp.password !== undefined,
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  const shutdown = () => server.close(() => process.exit(0));
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

void main();
