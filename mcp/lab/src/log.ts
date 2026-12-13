// Structured JSON logging. One line per event. Callers pass only whitelisted,
// non-sensitive fields: never mail content, addresses from messages, search
// terms, tokens, codes, passwords or Authorization headers.

export type LogFields = Record<string, string | number | boolean | null | undefined>;
export type LogSink = (line: string) => void;

export interface Logger {
  event(kind: string, fields: LogFields): void;
}

export function createLogger(sink: LogSink = (line) => process.stdout.write(line + "\n")): Logger {
  return {
    event(kind, fields) {
      const entry: Record<string, unknown> = {
        severity: fields.outcome === "error" ? "ERROR" : "INFO",
        time: new Date().toISOString(),
        event: kind,
      };
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) entry[k] = v;
      }
      sink(JSON.stringify(entry));
    },
  };
}

/** Error classes whose messages are safe to log (no user data). Others are logged by name only. */
export function errorKind(err: unknown): string {
  if (err instanceof Error) return err.name || "Error";
  return "unknown";
}
