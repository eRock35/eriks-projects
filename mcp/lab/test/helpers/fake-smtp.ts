// A local SMTP server for tests (smtp-server, by the nodemailer author). It
// offers STARTTLS with a self-signed certificate that only the tests trust,
// refuses AUTH before TLS, checks the credentials, and captures every message.

import type { AddressInfo } from "node:net";
import { SMTPServer, type SMTPServerOptions } from "smtp-server";
import { simpleParser } from "mailparser";
import { TEST_SMTP_CERT, TEST_SMTP_KEY } from "./smtp-test-cert.js";

export interface CapturedMail {
  /** SMTP envelope. */
  mailFrom: string;
  rcptTo: string[];
  /** Headers. */
  from: string;
  to: string;
  subject: string;
  text: string;
  /** Whether the session had TLS when the message was sent. */
  secure: boolean;
}

export interface FakeSmtp {
  port: number;
  messages: CapturedMail[];
  /** AUTH attempts seen (any outcome). */
  authAttempts: number;
  /** When set, DATA is answered with this SMTP code (e.g. 550) instead of 250. */
  rejectDataWith: number | null;
  /** Called with each accepted message's raw source (e.g. to deliver it into the fake IMAP INBOX). */
  onMessage: ((raw: Buffer) => Promise<void>) | null;
  /** The 6-digit code in the newest captured message. */
  lastCode(): string;
  close(): Promise<void>;
}

export function codeFromText(text: string): string {
  const m = /^\s*([0-9]{6})\s*$/m.exec(text);
  if (!m?.[1]) throw new Error("no code in the message");
  return m[1];
}

export async function startFakeSmtp(opts: { user: string; pass: string; starttls?: boolean }): Promise<FakeSmtp> {
  const fake: FakeSmtp = {
    port: 0,
    messages: [],
    authAttempts: 0,
    rejectDataWith: null,
    onMessage: null,
    lastCode() {
      const last = fake.messages.at(-1);
      if (!last) throw new Error("no message captured");
      return codeFromText(last.text);
    },
    close: async () => {},
  };
  const options: SMTPServerOptions = {
    secure: false,
    key: TEST_SMTP_KEY,
    cert: TEST_SMTP_CERT,
    // a server without TLS: STARTTLS is neither advertised nor accepted
    // (hideSTARTTLS alone still accepts the command when a client tries it)
    hideSTARTTLS: opts.starttls === false,
    disabledCommands: opts.starttls === false ? ["STARTTLS"] : [],
    allowInsecureAuth: false,
    authMethods: ["PLAIN", "LOGIN"],
    logger: false,
    disableReverseLookup: true,
    onAuth(auth, _session, cb) {
      fake.authAttempts++;
      if (auth.username === opts.user && auth.password === opts.pass) return cb(null, { user: auth.username });
      return cb(Object.assign(new Error("Invalid credentials"), { responseCode: 535 }));
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      new Promise<void>((resolve, reject) => {
        stream.on("end", () => resolve());
        stream.on("error", reject);
      })
        .then(() => simpleParser(Buffer.concat(chunks)))
        .then(async (mail) => {
          if (fake.rejectDataWith !== null) {
            return cb(Object.assign(new Error("Rejected by test"), { responseCode: fake.rejectDataWith }));
          }
          fake.messages.push({
            mailFrom: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
            rcptTo: session.envelope.rcptTo.map((r) => r.address),
            from: mail.from?.text ?? "",
            to: Array.isArray(mail.to) ? mail.to.map((a) => a.text).join(", ") : (mail.to?.text ?? ""),
            subject: mail.subject ?? "",
            text: mail.text ?? "",
            secure: session.secure,
          });
          if (fake.onMessage) await fake.onMessage(Buffer.concat(chunks));
          cb();
        })
        .catch((err: Error) => cb(err));
    },
  };
  const server = new SMTPServer(options);
  server.on("error", () => {});
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.port = (server.server.address() as AddressInfo).port;
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return fake;
}
