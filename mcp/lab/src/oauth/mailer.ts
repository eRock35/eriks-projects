// Sends the one-time sign-in code by SMTP. The sender and the only recipient
// are both OWNER_EMAIL, fixed when the mailer is built: nothing in a request
// can change who is mailed. TLS is mandatory (STARTTLS on 587, implicit TLS on
// 465); the message is plain text without links.

import nodemailer from "nodemailer";
import type { ConnectionOptions } from "node:tls";
import type { SmtpSettings } from "../config.js";

export const CODE_SUBJECT = "Your sign-in code for the Lab apps connector";

/** Hard ceiling for one send, so /authorize answers well inside 10 s. */
// iCloud's SMTP server waits 3-5 s before its greeting (measured from Cloud
// Run, 2026-12-13), so a send needs room: up to 9.5 s for the first attempt and a
// retry only if at least 3 s of the 12 s remain (a server that never answers is given up on after 9.5 s). /authorize is a page a person's browser loads, not one of the
// endpoints Claude's servers call, so this wait is acceptable there.
export const SEND_DEADLINE_MS = 12000;
const FIRST_ATTEMPT_MS = 9500;

export class SendError extends Error {
  override name = "SendError";
  constructor(
    /** SMTP response code class ("4xx", "5xx") or "none" (no SMTP reply: network, TLS, timeout). */
    readonly smtpClass: "4xx" | "5xx" | "none",
  ) {
    super(`code email not sent (${smtpClass})`);
  }
}

export interface CodeMailer {
  /** True when a password is configured, i.e. a code can be sent at all. */
  available(): boolean;
  sendCode(opts: { code: string; redirectHost: string }): Promise<void>;
}

export function codeEmailText(code: string, redirectHost: string): string {
  return [
    "Your sign-in code for the Lab apps connector is:",
    "",
    `    ${code}`,
    "",
    "It expires in 10 minutes and works once.",
    `The app asking for access will be sent back to: ${redirectHost}`,
    "",
    "If you did not start this, ignore it. Nobody can sign in without this code.",
    "",
  ].join("\n");
}

function classify(err: unknown): SendError["smtpClass"] {
  const rc = (err as { responseCode?: unknown } | null)?.responseCode;
  if (typeof rc === "number") {
    if (rc >= 500 && rc < 600) return "5xx";
    if (rc >= 400 && rc < 500) return "4xx";
  }
  return "none";
}

/**
 * `settings` is read at send time (it is the live config object). `tlsOverride`
 * exists only for tests (a fake server whose self-signed certificate is trusted
 * through `ca`); production verifies the real certificate.
 */
export function createCodeMailer(
  settings: SmtpSettings,
  ownerEmail: string,
  opts: { tlsOverride?: ConnectionOptions; deadlineMs?: number } = {},
): CodeMailer {
  const deadlineMs = opts.deadlineMs ?? SEND_DEADLINE_MS;
  return {
    available: () => !!settings.password,

    async sendCode({ code, redirectHost }) {
      if (!settings.password) throw new SendError("none");
      const implicitTls = settings.port === 465;
      const started = Date.now();
      const attempt = async (budgetMs: number): Promise<void> => {
        const transport = nodemailer.createTransport({
          host: settings.host,
          port: settings.port,
          secure: implicitTls,
          // STARTTLS is mandatory: never authenticate or send in clear text
          requireTLS: true,
          ignoreTLS: false,
          tls: opts.tlsOverride ?? { servername: settings.host, minVersion: "TLSv1.2", rejectUnauthorized: true },
          auth: { user: settings.user, pass: settings.password },
          // each no longer than the attempt itself; the slow part is the greeting
          connectionTimeout: budgetMs,
          greetingTimeout: budgetMs,
          socketTimeout: budgetMs,
          dnsTimeout: 2000,
          logger: false,
          debug: false,
        });
        let timer: NodeJS.Timeout | undefined;
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new SendError("none")), budgetMs);
        });
        try {
          await Promise.race([
            transport.sendMail({
              from: ownerEmail,
              to: ownerEmail,
              envelope: { from: ownerEmail, to: [ownerEmail] },
              subject: CODE_SUBJECT,
              text: codeEmailText(code, redirectHost),
              disableFileAccess: true,
              disableUrlAccess: true,
            }),
            deadline,
          ]);
        } catch (err) {
          throw err instanceof SendError ? err : new SendError(classify(err));
        } finally {
          clearTimeout(timer);
          transport.close();
        }
      };
      // The mail server now and then does not answer a connection at all (a
      // 4 s connect timeout on iCloud, 2026-12-13). When there was NO SMTP
      // response - so nothing was accepted - try once more inside what is left
      // of the deadline. A server that answered with a refusal is not retried.
      try {
        await attempt(Math.min(FIRST_ATTEMPT_MS, deadlineMs));
      } catch (err) {
        const left = deadlineMs - (Date.now() - started);
        if (!(err instanceof SendError) || err.smtpClass !== "none" || left < 3000) throw err;
        await attempt(left);
      }
    },
  };
}
