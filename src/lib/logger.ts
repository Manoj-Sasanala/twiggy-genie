export type LogLevel = "debug" | "info" | "warn" | "error";

const REDACTED_VALUE = "[REDACTED]";
const SENSITIVE_KEY_RE =
  /authorization|cookie|password|token|apikey|api_key|secret|email/i;

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = REDACTED_VALUE;
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Emits a structured single-line JSON log event with automatic redaction
 * of sensitive fields (authorization, cookie, password, token, apikey, secret, email).
 */
export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactValue(fields) as Record<string, unknown>),
  };

  const line = JSON.stringify(payload);
  switch (level) {
    case "error":
      console.error(line);
      break;
    case "warn":
      console.warn(line);
      break;
    case "debug":
      console.debug(line);
      break;
    default:
      console.info(line);
      break;
  }
}

export interface ServerTimingEntry {
  name: string;
  durMs: number;
  desc?: string;
}

/**
 * Builds an RFC-compliant `Server-Timing` header value, e.g.:
 * `auth;dur=4.2, db;dur=12.8, total;dur=21.5`
 */
export function createServerTimingHeader(entries: ServerTimingEntry[]): string {
  return entries
    .filter((e) => e.name && Number.isFinite(e.durMs) && e.durMs >= 0)
    .map((e) => {
      const safeName = e.name.replace(/[^a-zA-Z0-9_-]/g, "_");
      const dur = e.durMs.toFixed(1);
      if (e.desc) {
        const safeDesc = e.desc.replace(/"/g, "");
        return `${safeName};dur=${dur};desc="${safeDesc}"`;
      }
      return `${safeName};dur=${dur}`;
    })
    .join(", ");
}
