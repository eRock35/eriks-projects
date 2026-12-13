// Redirect URI policy. Only two shapes are ever accepted, for any client:
//   1. exactly https://claude.ai/api/mcp/auth_callback (claude.ai, Desktop, mobile, Cowork)
//   2. a loopback http://localhost[:port]/path or http://127.0.0.1[:port]/path (Claude Code, RFC 8252)
// Matching against a client's registered URIs is exact, except that the port
// of a loopback URI is ignored. Validation works on the raw string with
// anchored patterns, so URL-parser normalisation cannot smuggle in a
// lookalike host, userinfo, query or fragment.

export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

const LOOPBACK_RE = /^http:\/\/(localhost|127\.0\.0\.1)(?::(\d{1,5}))?(\/[A-Za-z0-9\-._~%/]*)?$/;

interface Loopback {
  host: string;
  port: number | undefined;
  path: string;
}

function parseLoopback(uri: string): Loopback | null {
  const m = LOOPBACK_RE.exec(uri);
  if (!m) return null;
  const host = m[1] as string;
  let port: number | undefined;
  if (m[2] !== undefined) {
    port = Number(m[2]);
    if (port < 1 || port > 65535) return null;
  }
  const path = m[3] ?? "/";
  // no dot-segments or encoded slashes that could change the path meaning
  if (/(^|\/)\.\.?(\/|$)/.test(path) || /%2f|%5c|%2e/i.test(path)) return null;
  return { host, port, path };
}

export function isAllowedRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 512) return false;
  return uri === CLAUDE_CALLBACK || parseLoopback(uri) !== null;
}

/** True if `requested` is allowed and matches one of `registered` (loopback port ignored). */
export function matchRedirectUri(requested: string, registered: readonly string[]): boolean {
  if (!isAllowedRedirectUri(requested)) return false;
  const req = parseLoopback(requested);
  for (const reg of registered) {
    if (!isAllowedRedirectUri(reg)) continue;
    if (req === null) {
      if (reg === requested) return true;
      continue;
    }
    const r = parseLoopback(reg);
    if (r && r.host === req.host && r.path === req.path) return true;
  }
  return false;
}
