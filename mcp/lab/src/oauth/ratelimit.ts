// Per-IP fixed-window rate limiting, in memory. Each Cloud Run instance keeps
// its own counters, which is enough to blunt brute force and registration spam.

import type { RequestHandler, Response } from "express";

export function rateLimit(opts: {
  windowMs: number;
  max: number;
  now?: () => number;
  /** Custom answer when limited (default: OAuth-style JSON 429). Retry-After is already set. */
  onLimit?: (res: Response) => void;
}): RequestHandler {
  const now = opts.now ?? Date.now;
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const t = now();
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      if (hits.size > 10_000) hits.clear();
    }
    const key = req.ip ?? "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + opts.windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    if (entry.count > opts.max) {
      res.set("Retry-After", String(Math.ceil((entry.resetAt - t) / 1000)));
      res.set("Cache-Control", "no-store");
      if (opts.onLimit) return opts.onLimit(res);
      res.status(429).json({ error: "temporarily_unavailable", error_description: "Too many requests" });
      return;
    }
    next();
  };
}
