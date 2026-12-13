// Reads the Lab apps' own public (or token-scoped, read-only) JSON routes.
// Every address is a fixed origin from the configuration plus a fixed path:
// no tool argument ever becomes a host, and path segments are checked before
// they are joined. Redirects are refused, bodies are size-capped and parsed as
// JSON only, and a slow app is cut off rather than holding the request.

export class SourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}

export interface FetchOptions {
  query?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Shown to the caller in place of the upstream's status on failure. */
  label: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const MAX_BYTES = 4 * 1024 * 1024;

export class SourceClient {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async getJson(origin: string, path: string, opts: FetchOptions): Promise<unknown> {
    if (!path.startsWith("/") || path.includes("//") || path.includes("..") || /%2e|%2f|%5c|\\/i.test(path)) {
      throw new SourceError("Bad request path.");
    }
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new SourceError("Bad request path.");
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12_000);
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method: "GET",
        redirect: "error",
        signal: ctrl.signal,
        headers: { Accept: "application/json", "User-Agent": "lab-mcp/0.1", ...opts.headers },
      });
    } catch (err) {
      clearTimeout(timer);
      const timedOut = err instanceof Error && err.name === "AbortError";
      throw new SourceError(`${opts.label} did not answer${timedOut ? " in time" : ""}.`);
    }
    try {
      if (res.status === 401 || res.status === 403) {
        throw new SourceError(`${opts.label} refused the request (${res.status}).`);
      }
      if (res.status === 404) throw new SourceError(`${opts.label}: not found.`);
      if (res.status === 429) throw new SourceError(`${opts.label} is rate-limiting; try again in a minute.`);
      if (!res.ok) throw new SourceError(`${opts.label} answered with an error (${res.status}).`);
      const type = res.headers.get("content-type") ?? "";
      if (!type.includes("json")) throw new SourceError(`${opts.label} did not answer with data.`);
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > MAX_BYTES) throw new SourceError(`${opts.label} answered with too much data.`);
      const text = await readCapped(res, MAX_BYTES, opts.label);
      try {
        return JSON.parse(text);
      } catch {
        throw new SourceError(`${opts.label} answered with data that could not be read.`);
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readCapped(res: Response, max: number, label: string): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel();
      throw new SourceError(`${label} answered with too much data.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Keeps a tool's answer under `maxChars` of JSON by halving the largest array
 * (searched two levels deep) until it fits. The answer says when it was cut.
 */
export function fitResult(data: unknown, maxChars = 60_000): { data: unknown; truncated: boolean } {
  let copy = structuredClone(data);
  let truncated = false;
  for (let i = 0; i < 40 && JSON.stringify(copy).length > maxChars; i++) {
    const arr = largestArray(copy, 0);
    if (!arr || arr.length <= 1) break;
    arr.length = Math.floor(arr.length / 2);
    truncated = true;
  }
  if (JSON.stringify(copy).length > maxChars) {
    copy = { note: "The answer was too large to return." };
    truncated = true;
  }
  return { data: copy, truncated };
}

function largestArray(node: unknown, depth: number): unknown[] | undefined {
  let best: unknown[] | undefined;
  let bestSize = 0;
  const consider = (a: unknown[]) => {
    const size = JSON.stringify(a).length;
    if (size > bestSize) {
      best = a;
      bestSize = size;
    }
  };
  if (Array.isArray(node)) {
    consider(node);
    if (depth < 2) for (const item of node.slice(0, 5)) {
      const inner = largestArray(item, depth + 1);
      if (inner) consider(inner);
    }
  } else if (node && typeof node === "object" && depth <= 2) {
    for (const v of Object.values(node)) {
      const inner = largestArray(v, depth + 1);
      if (inner) consider(inner);
    }
  }
  return best;
}
