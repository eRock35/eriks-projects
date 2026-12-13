// Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document):
// a client_id that is an https URL names a JSON document describing the client.

import { isIP } from "node:net";
import { isAllowedRedirectUri } from "./redirect.js";
import { guardedHttpsGet, type SmallFetch } from "./netguard.js";

export interface CimdClient {
  clientId: string;
  clientName?: string;
  redirectUris: string[];
}

export const CIMD_MAX_BYTES = 16 * 1024;
export const CIMD_TIMEOUT_MS = 3000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 100;

export class CimdError extends Error {
  override name = "CimdError";
}

/** Syntactic check that a client_id is a CIMD URL we are willing to fetch. */
export function parseCimdUrl(clientId: string): URL | null {
  if (clientId.length > 512 || !clientId.startsWith("https://")) return null;
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.port) return null;
  if (url.pathname === "/" || url.pathname === "") return null; // the draft requires a path
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) || !host.includes(".") || host.endsWith(".localhost") || host === "localhost") return null;
  if (/\/\.\.?(\/|$)/.test(url.pathname)) return null;
  // the URL must already be in canonical form
  if (url.toString() !== clientId) return null;
  return url;
}

export class CimdResolver {
  private readonly cache = new Map<string, { client: CimdClient; until: number }>();

  constructor(
    private readonly fetcher: SmallFetch = guardedHttpsGet,
    private readonly now: () => number = Date.now,
  ) {}

  async resolve(clientId: string): Promise<CimdClient> {
    const url = parseCimdUrl(clientId);
    if (!url) throw new CimdError("client_id is not an acceptable metadata document URL");
    const hit = this.cache.get(clientId);
    if (hit && hit.until > this.now()) return hit.client;

    let res;
    try {
      res = await this.fetcher(url, { maxBytes: CIMD_MAX_BYTES, timeoutMs: CIMD_TIMEOUT_MS });
    } catch {
      throw new CimdError("client metadata document could not be fetched");
    }
    if (res.status !== 200) throw new CimdError("client metadata document could not be fetched");
    if (!/^application\/(.+\+)?json\b/i.test(res.contentType)) {
      throw new CimdError("client metadata document is not JSON");
    }
    let doc: unknown;
    try {
      doc = JSON.parse(res.body);
    } catch {
      throw new CimdError("client metadata document is not valid JSON");
    }
    const client = validateCimdDocument(doc, clientId);
    if (this.cache.size >= CACHE_MAX) this.cache.clear();
    this.cache.set(clientId, { client, until: this.now() + CACHE_TTL_MS });
    return client;
  }
}

export function validateCimdDocument(doc: unknown, clientId: string): CimdClient {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new CimdError("metadata document is not an object");
  const d = doc as Record<string, unknown>;
  if (d.client_id !== clientId) throw new CimdError("metadata document client_id does not match its URL");
  const method = d.token_endpoint_auth_method ?? "none";
  if (method !== "none") throw new CimdError("only public clients (token_endpoint_auth_method none) are supported");
  if (
    "client_secret" in d ||
    "client_secret_expires_at" in d
  ) {
    throw new CimdError("metadata document must not contain a client secret");
  }
  const uris = d.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
    throw new CimdError("metadata document has no usable redirect_uris");
  }
  const allowed = uris.filter(isAllowedRedirectUri);
  if (allowed.length === 0) throw new CimdError("metadata document has no allowed redirect_uris");
  const name = typeof d.client_name === "string" ? d.client_name.slice(0, 100) : undefined;
  return { clientId, clientName: name, redirectUris: allowed };
}
