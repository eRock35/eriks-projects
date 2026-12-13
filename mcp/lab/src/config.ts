// Configuration from the environment. The server refuses to start without the
// settings that keep it closed (issuer, owner address, signing key).

/** Outgoing mail for the sign-in code. Always TLS (STARTTLS required on 587). */
export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  /** An iCloud app-specific password. Undefined: sign-in is not available yet. */
  password: string | undefined;
}

/** Where each Lab app answers. Fixed hosts only: no tool can choose an address. */
export interface Sources {
  lab: string;
  trip: string;
  football: string;
  beer: string;
  friction: string;
  /** Trip Planner's read-only assistant token (tp_ro_...). Undefined: the trip tools say how to connect it. */
  tripToken: string | undefined;
}

export interface Config {
  publicUrl: string; // no trailing slash
  resourceUrl: string; // `${publicUrl}/mcp`
  /** The owner: the only recipient of sign-in codes and the subject of every token. */
  ownerEmail: string;
  signingKey: string;
  smtp: SmtpSettings;
  sources: Sources;
  store: "firestore" | "memory";
  firestoreDatabase: string | undefined;
  /** Collection name prefix in Firestore, so this server can share a database. */
  collectionPrefix: string;
  googleCloudProject: string | undefined;
  port: number;
}

export class ConfigError extends Error {}

function required(env: NodeJS.ProcessEnv, name: string, missing: string[]): string {
  const value = env[name]?.trim();
  if (!value) {
    missing.push(name);
    return "";
  }
  return value;
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

/** One plain address (no display name, no list), lowercased. */
export function parseOwnerEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new ConfigError("OWNER_EMAIL must be one plain email address");
  return email;
}

function parsePort(value: string | undefined, fallback: string, name: string): number {
  const port = Number(value?.trim() || fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError(`${name} is not a valid port`);
  return port;
}

export function normalizePublicUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError("PUBLIC_URL is not a valid URL");
  }
  const isLoopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new ConfigError("PUBLIC_URL must use https (http is allowed only for localhost)");
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new ConfigError("PUBLIC_URL must not contain a query, fragment or credentials");
  }
  return url.toString().replace(/\/+$/, "");
}

function sourceUrl(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const raw = env[name]?.trim() || fallback;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ConfigError(`${name} is not a valid URL`);
  }
  const loopback = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) {
    throw new ConfigError(`${name} must be an https address (http only for localhost)`);
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) {
    throw new ConfigError(`${name} must be an origin only, like https://example.com`);
  }
  return u.origin;
}

const TRIP_TOKEN_RE = /^tp_ro_[A-Za-z0-9_-]{20,100}$/;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const missing: string[] = [];
  const publicUrl = required(env, "PUBLIC_URL", missing);
  const owner = required(env, "OWNER_EMAIL", missing);
  const signingKey = required(env, "SIGNING_KEY", missing);
  if (missing.length > 0) {
    throw new ConfigError(`Missing required settings: ${missing.join(", ")}`);
  }
  const ownerEmail = parseOwnerEmail(owner);

  const store = (env.STORE ?? "firestore").trim();
  if (store !== "firestore" && store !== "memory") {
    throw new ConfigError("STORE must be 'firestore' or 'memory'");
  }
  const smtpPort = parsePort(env.SMTP_PORT, "587", "SMTP_PORT");
  const port = parsePort(env.PORT, "8080", "PORT");
  const base = normalizePublicUrl(publicUrl);

  // SMTP_PASSWORD, or IMAP_PASSWORD so the iCloud connector's secret can be mounted as it is.
  const password = env.SMTP_PASSWORD?.trim() || env.IMAP_PASSWORD?.trim() || undefined;
  const tripToken = env.TRIP_TOKEN?.trim() || undefined;
  if (tripToken && !TRIP_TOKEN_RE.test(tripToken)) {
    throw new ConfigError("TRIP_TOKEN is not a Trip Planner read-only token (tp_ro_...)");
  }
  const prefix = env.COLLECTION_PREFIX?.trim() || "labmcp_";
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(prefix)) throw new ConfigError("COLLECTION_PREFIX must be lowercase letters, digits or _");

  return {
    publicUrl: base,
    resourceUrl: `${base}/mcp`,
    ownerEmail,
    signingKey,
    smtp: {
      host: env.SMTP_HOST?.trim() || "smtp.mail.me.com",
      port: smtpPort,
      user: env.SMTP_USER?.trim() || ownerEmail,
      password,
    },
    sources: {
      lab: sourceUrl(env, "LAB_URL", "https://challenge.strongtechnicalconsulting.com"),
      trip: sourceUrl(env, "TRIP_URL", "https://trip.strongtechnicalconsulting.com"),
      football: sourceUrl(env, "FOOTBALL_URL", "https://footballapp.strongtechnicalconsulting.com"),
      beer: sourceUrl(env, "BEER_URL", "https://beer.strongtechnicalconsulting.com"),
      friction: sourceUrl(env, "FRICTION_URL", "https://friction.strongtechnicalconsulting.com"),
      tripToken,
    },
    store,
    firestoreDatabase: env.FIRESTORE_DATABASE?.trim() || undefined,
    collectionPrefix: prefix,
    googleCloudProject: env.GOOGLE_CLOUD_PROJECT?.trim() || undefined,
    port,
  };
}
