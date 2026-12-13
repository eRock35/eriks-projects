// The HTML pages: the sign-in code form, the consent page and plain message
// pages. All are served with a strict CSP (no scripts at all, inline style by
// nonce only).

import type { Response } from "express";
import { randomToken } from "./crypto.js";

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function send(res: Response, status: number, title: string, body: string, formTarget?: string): void {
  const nonce = randomToken(16);
  // undefined: no form on the page; "": the form posts to this server only;
  // otherwise also allow the client's origin (the consent POST redirects there).
  const formAction =
    formTarget === undefined ? "form-action 'none'" : `form-action 'self'${formTarget ? ` ${formTarget}` : ""}`;
  res.set({
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
    "X-Frame-Options": "DENY",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  res.status(status).send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1a1a1a;background:#fff}
h1{font-size:1.3rem}.muted{color:#555}.warn{background:#fff4e5;border-left:4px solid #e08a00;padding:.5rem .75rem}
button{font:inherit;padding:.5rem 1.25rem;margin-right:.5rem;border-radius:6px;border:1px solid #888;background:#f4f4f4;cursor:pointer}
button.primary{background:#1a5fd0;color:#fff;border-color:#1a5fd0}code{word-break:break-all}
input.code{font:1.5rem/1.2 ui-monospace,monospace;letter-spacing:.3rem;width:9rem;padding:.4rem;margin:.5rem 0 1rem;display:block}
.err{color:#a40000}
</style></head><body>${body}</body></html>`);
}

export function errorPage(res: Response, status: number, message: string): void {
  send(res, status, "Not allowed", `<h1>${escapeHtml(message)}</h1>`);
}

/** A plain message page (sign-in unavailable, too many attempts, mail failure). */
export function messagePage(res: Response, status: number, title: string, message: string): void {
  send(res, status, title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
}

export function codePage(
  res: Response,
  opts: { pendingId: string; redirectHost: string; error?: string; status?: number },
): void {
  const err = opts.error ? `<p class="err">${escapeHtml(opts.error)}</p>` : "";
  send(
    res,
    opts.status ?? 200,
    "Enter your sign-in code",
    `<h1>Enter your sign-in code</h1>
<p>A 6-digit code was emailed to the owner's address. It expires in 10 minutes.</p>
<p class="muted">The app asking for access returns to <code>${escapeHtml(opts.redirectHost)}</code>.</p>
${err}
<form method="post" action="/oauth/code">
<input type="hidden" name="pending_id" value="${escapeHtml(opts.pendingId)}">
<label for="code">Code</label>
<input class="code" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" minlength="6" required autofocus>
<button class="primary" type="submit">Continue</button>
</form>`,
    "",
  );
}

export function consentPage(
  res: Response,
  opts: { consentId: string; appLabel: string; redirectHost: string; loopback: boolean; formTarget: string },
): void {
  const warn = opts.loopback
    ? `<p class="warn">This app receives the authorization on your own computer (<code>${escapeHtml(opts.redirectHost)}</code>). Only continue if you just started this from Claude Code on this computer.</p>`
    : "";
  send(
    res,
    200,
    "Allow access to your Lab apps?",
    `<h1>Allow access to your Lab apps?</h1>
<p><strong>${escapeHtml(opts.appLabel)}</strong> wants to read your Lab apps: the Lab list, your trips, the football board, breweries and Friction. It cannot change anything in them.</p>
<p class="muted">Your sign-in code was accepted. You will be sent back to <code>${escapeHtml(opts.redirectHost)}</code>.</p>
${warn}
<form method="post" action="/oauth/consent">
<input type="hidden" name="consent_id" value="${escapeHtml(opts.consentId)}">
<button class="primary" type="submit" name="decision" value="allow">Allow</button>
<button type="submit" name="decision" value="deny">Deny</button>
</form>`,
    opts.formTarget,
  );
}
