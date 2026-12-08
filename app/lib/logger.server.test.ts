import { afterEach, describe, expect, it, vi } from "vitest";

import { REDACTED, formatLogLine, isSensitiveKey, logger, serializeError } from "./logger.server";

const NOW = new Date("2026-01-02T03:04:05.000Z");

function parse(line: string): Record<string, unknown> {
  return JSON.parse(line) as Record<string, unknown>;
}

describe("formatLogLine", () => {
  it("writes level, msg, time and the fields", () => {
    expect(parse(formatLogLine("info", "hello", { shop: "a.myshopify.com" }, NOW))).toEqual({
      level: "info",
      msg: "hello",
      time: "2026-01-02T03:04:05.000Z",
      shop: "a.myshopify.com",
    });
  });

  it("keeps an Error's message, name and stack instead of logging {}", () => {
    const error = new TypeError("boom");
    const line = parse(formatLogLine("error", "failed", { error }, NOW));
    const logged = line.error as Record<string, unknown>;

    expect(logged.name).toBe("TypeError");
    expect(logged.message).toBe("boom");
    expect(String(logged.stack)).toContain("boom");
  });

  it("keeps own error properties such as a Prisma error code, and the cause", () => {
    const root = new Error("socket closed");
    const error = Object.assign(new Error("Query failed", { cause: root }), {
      code: "P2024",
      meta: { target: "Session" },
    });
    const logged = parse(formatLogLine("error", "db", { error }, NOW)).error as Record<
      string,
      unknown
    >;

    expect(logged.code).toBe("P2024");
    expect(logged.meta).toEqual({ target: "Session" });
    expect((logged.cause as Record<string, unknown>).message).toBe("socket closed");
  });

  it("does not throw on BigInt values", () => {
    const line = parse(formatLogLine("info", "session", { userId: 42n }, NOW));

    expect(line.userId).toBe("42");
  });

  it("marks circular references instead of throwing", () => {
    const node: Record<string, unknown> = { name: "a" };
    node.self = node;

    expect(parse(formatLogLine("info", "loop", { node }, NOW)).node).toEqual({
      name: "a",
      self: "[circular]",
    });
  });

  it("writes an object referenced twice by siblings both times", () => {
    const shared = { id: 1 };

    expect(
      parse(formatLogLine("info", "dup", { first: shared, second: shared }, NOW)),
    ).toMatchObject({ first: { id: 1 }, second: { id: 1 } });
  });

  it("does not let a field overwrite level, msg or time", () => {
    const line = parse(formatLogLine("warn", "real", { level: "info", msg: "fake", time: 0 }, NOW));

    expect(line.level).toBe("warn");
    expect(line.msg).toBe("real");
    expect(line.time).toBe("2026-01-02T03:04:05.000Z");
    expect(line["fields.level"]).toBe("info");
    expect(line["fields.msg"]).toBe("fake");
    expect(line["fields.time"]).toBe(0);
  });

  it("redacts credential-like keys at any depth", () => {
    const session = {
      id: "offline_a.myshopify.com",
      shop: "a.myshopify.com",
      accessToken: "anything",
      headers: { Authorization: "Bearer abc", cookie: "x=1" },
    };
    const line = parse(formatLogLine("info", "session", { session, apiSecretKey: "k" }, NOW));

    expect(line.apiSecretKey).toBe(REDACTED);
    expect(line.session).toEqual({
      id: "offline_a.myshopify.com",
      shop: "a.myshopify.com",
      accessToken: REDACTED,
      headers: { Authorization: REDACTED, cookie: REDACTED },
    });
  });

  it("redacts Shopify tokens embedded in text, including error messages", () => {
    const token = `shpat_${"a1".repeat(16)}`;
    const line = formatLogLine(
      "error",
      `call with ${token}`,
      { error: new Error(`bad ${token}`) },
      NOW,
    );

    expect(line).not.toContain(token);
    expect(line).toContain(`shpat_${REDACTED}`);
  });

  it("redacts refresh tokens embedded in text", () => {
    // Expiring offline access tokens come with a shprt_ refresh token, which
    // can mint new access tokens for 90 days.
    const token = `shprt_${"z9".repeat(16)}`;
    const line = formatLogLine(
      "error",
      "refresh failed",
      { error: new Error(`body ${token}`) },
      NOW,
    );

    expect(line).not.toContain(token);
    expect(line).toContain(`shprt_${REDACTED}`);
  });

  it("truncates very deep values", () => {
    let deep: Record<string, unknown> = { leaf: true };

    for (let i = 0; i < 20; i += 1) {
      deep = { next: deep };
    }

    expect(formatLogLine("info", "deep", { deep }, NOW)).toContain("[truncated]");
  });

  it("drops functions and undefined fields like JSON.stringify does", () => {
    expect(parse(formatLogLine("info", "x", { fn: () => 1, nothing: undefined }, NOW))).toEqual({
      level: "info",
      msg: "x",
      time: "2026-01-02T03:04:05.000Z",
    });
  });

  it("still returns a line when a field getter throws", () => {
    const hostile = {
      get value() {
        throw new Error("getter failed");
      },
    };
    const line = parse(formatLogLine("error", "hostile", { hostile }, NOW));

    expect(line).toMatchObject({ level: "error", msg: "hostile", logError: "getter failed" });
  });
});

describe("serializeError", () => {
  it("wraps a non-Error throw as a message", () => {
    expect(serializeError("plain string")).toEqual({ message: "plain string" });
    expect(serializeError(404)).toEqual({ message: "404" });
    expect(serializeError(undefined)).toEqual({ message: "undefined" });
  });
});

describe("isSensitiveKey", () => {
  it("matches credential names in any casing or separator style", () => {
    for (const key of [
      "accessToken",
      "access_token",
      "X-Shopify-Hmac-Sha256",
      "clientSecret",
      "password",
      "Set-Cookie",
    ]) {
      expect(isSensitiveKey(key)).toBe(true);
    }
  });

  it("leaves ordinary fields alone", () => {
    for (const key of ["shop", "requestId", "topic", "webhookId", "userErrors", "scope"]) {
      expect(isSensitiveKey(key)).toBe(false);
    }
  });
});

describe("logger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("routes errors to console.error and the rest to console.warn", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    logger.error("bad", { userId: 1n });
    logger.info("fine");

    expect(error).toHaveBeenCalledOnce();
    expect(parse(String(error.mock.calls[0][0]))).toMatchObject({ level: "error", userId: "1" });
    expect(warn).toHaveBeenCalledOnce();
  });
});
