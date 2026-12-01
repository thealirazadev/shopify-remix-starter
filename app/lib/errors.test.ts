import { describe, expect, it } from "vitest";

import { apiError, newRequestId } from "./errors";

describe("apiError", () => {
  it("builds the consistent error shape", () => {
    const body = apiError("INVALID_INPUT", "Bad input.", "req_123");

    expect(body).toEqual({
      error: { code: "INVALID_INPUT", message: "Bad input.", requestId: "req_123" },
    });
  });
});

describe("newRequestId", () => {
  it("returns a req_-prefixed, non-empty id", () => {
    const id = newRequestId();

    expect(id.startsWith("req_")).toBe(true);
    expect(id.length).toBeGreaterThan(4);
  });

  it("returns unique ids across calls", () => {
    expect(newRequestId()).not.toBe(newRequestId());
  });

  it("wraps a v4 UUID so ids have a fixed length and full entropy", () => {
    expect(newRequestId()).toMatch(
      /^req_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("does not repeat across many calls", () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => newRequestId()));

    expect(ids.size).toBe(10_000);
  });
});
