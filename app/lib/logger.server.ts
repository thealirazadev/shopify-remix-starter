// Structured JSON line logger. No console.log in committed code; use this
// everywhere a server-side event needs to be recorded.
//
// Field values are made safe before they are written:
// - Error values (including ones nested in objects or used as `cause`) keep
//   their name, message, stack and own properties such as Prisma's `code`,
//   instead of collapsing to `{}` under JSON.stringify. Pass the caught value
//   as-is: `logger.error("...", { error })`.
// - BigInt values (Session.userId is a BigInt) become strings, and circular
//   references become "[circular]", so a log call never throws.
// - Values under credential-like keys (accessToken, authorization, cookie,
//   *secret, *password, ...) and Shopify token strings inside any text are
//   redacted, so a stray session or header object cannot leak a token.
// - A field named like a reserved key (level, msg, time) is kept under
//   "fields.<name>" instead of overwriting the real one.

type LogLevel = "info" | "warn" | "error";

export interface LogFields {
  shop?: string;
  requestId?: string;
  [key: string]: unknown;
}

const RESERVED_KEYS = new Set(["level", "msg", "time"]);
const MAX_DEPTH = 8;
export const REDACTED = "[redacted]";

const SENSITIVE_KEYS = new Set([
  "authorization",
  "proxyauthorization",
  "cookie",
  "setcookie",
  "hmac",
  "xshopifyhmacsha256",
  "apisecretkey",
]);
const SENSITIVE_SUFFIXES = ["token", "secret", "password", "passwd"];

// Shopify access tokens and app secrets: shpat_ (Admin API access token,
// online or offline), shprt_ (refresh token of an expiring offline token),
// shpca_ (custom app), shppa_ (legacy private app or delegate token), shpss_
// (shared secret).
const SHOPIFY_TOKEN = /\b(shp(?:at|rt|ca|pa|ss)_)[A-Za-z0-9]+/g;

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");

  return (
    SENSITIVE_KEYS.has(normalized) ||
    SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
  );
}

export function redactText(text: string): string {
  return text.replace(SHOPIFY_TOKEN, `$1${REDACTED}`);
}

function sanitize(value: unknown, depth: number, ancestors: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (typeof value === "function" || typeof value === "symbol") {
    return undefined;
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }

  if (ancestors.has(value)) {
    return "[circular]";
  }

  if (depth >= MAX_DEPTH) {
    return "[truncated]";
  }

  ancestors.add(value);

  try {
    if (value instanceof Error) {
      return sanitizeError(value, depth, ancestors);
    }

    if (Array.isArray(value)) {
      return value.map((item) => sanitize(item, depth + 1, ancestors) ?? null);
    }

    return sanitizeEntries(Object.entries(value), depth, ancestors);
  } finally {
    // Only ancestors count as circular; the same object referenced from two
    // sibling fields is written both times.
    ancestors.delete(value);
  }
}

function sanitizeEntries(
  entries: [string, unknown][],
  depth: number,
  ancestors: WeakSet<object>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [key, item] of entries) {
    if (isSensitiveKey(key)) {
      out[key] = REDACTED;
      continue;
    }

    const clean = sanitize(item, depth + 1, ancestors);

    if (clean !== undefined) {
      out[key] = clean;
    }
  }

  return out;
}

function sanitizeError(
  error: Error,
  depth: number,
  ancestors: WeakSet<object>,
): Record<string, unknown> {
  const own = Object.entries(error).filter(
    ([key]) => key !== "name" && key !== "message" && key !== "stack" && key !== "cause",
  );
  const out: Record<string, unknown> = {
    name: error.name,
    message: redactText(String(error.message)),
    ...sanitizeEntries(own, depth, ancestors),
  };

  if (typeof error.stack === "string") {
    out.stack = redactText(error.stack);
  }

  if (error.cause !== undefined) {
    out.cause = sanitize(error.cause, depth + 1, ancestors);
  }

  return out;
}

/**
 * Turns any thrown value into a plain, JSON-safe object for logging. Errors
 * keep name, message, stack, cause and own properties; any other value is
 * wrapped as `{ message }`.
 */
export function serializeError(error: unknown): Record<string, unknown> {
  const clean = sanitize(error, 0, new WeakSet());

  if (clean !== null && typeof clean === "object" && !Array.isArray(clean)) {
    return clean as Record<string, unknown>;
  }

  return { message: clean === undefined ? String(error) : String(clean) };
}

/** Builds one JSON log line. Exported for tests; never throws. */
export function formatLogLine(
  level: LogLevel,
  msg: string,
  fields: LogFields = {},
  now: Date = new Date(),
): string {
  const entry: Record<string, unknown> = { level, msg: redactText(msg), time: now.toISOString() };

  try {
    const clean = sanitizeEntries(Object.entries(fields), -1, new WeakSet());

    for (const [key, value] of Object.entries(clean)) {
      entry[RESERVED_KEYS.has(key) ? `fields.${key}` : key] = value;
    }

    return JSON.stringify(entry);
  } catch (error) {
    // Not expected with the sanitizer above (a throwing getter is the only
    // known way in), but a logger must never turn a handled failure into a
    // crash, so fall back to the line without its fields.
    return JSON.stringify({
      level,
      msg: entry.msg,
      time: entry.time,
      logError: error instanceof Error ? redactText(error.message) : "unserializable fields",
    });
  }
}

function write(level: LogLevel, msg: string, fields?: LogFields): void {
  const line = formatLogLine(level, msg, fields);

  if (level === "error") {
    console.error(line);
  } else {
    console.warn(line);
  }
}

export const logger = {
  info: (msg: string, fields?: LogFields) => write("info", msg, fields),
  warn: (msg: string, fields?: LogFields) => write("warn", msg, fields),
  error: (msg: string, fields?: LogFields) => write("error", msg, fields),
};
