import { describe, expect, it } from "vitest";

import { assertValidEnv, parseBooleanFlag, parseScopes, validateEnv } from "./env";

const VALID = {
  SHOPIFY_API_KEY: "key",
  SHOPIFY_API_SECRET: "secret",
  SCOPES: "read_products,write_products",
  SHOPIFY_APP_URL: "https://example-tunnel.trycloudflare.com",
  DATABASE_URL: "file:./dev.sqlite",
};

describe("validateEnv", () => {
  it("accepts a complete configuration", () => {
    expect(validateEnv(VALID)).toEqual([]);
    expect(validateEnv({ ...VALID, BILLING_ENABLED: "true", BILLING_TEST: "False" })).toEqual([]);
  });

  it("names every missing variable in one message", () => {
    const [problem] = validateEnv({ ...VALID, SHOPIFY_API_SECRET: undefined, DATABASE_URL: "" });

    expect(problem).toContain("SHOPIFY_API_SECRET, DATABASE_URL");
  });

  it("treats a whitespace-only value as missing", () => {
    expect(validateEnv({ ...VALID, SHOPIFY_API_KEY: "   " })[0]).toContain("SHOPIFY_API_KEY");
  });

  it("does not echo secret values in its messages", () => {
    const problems = validateEnv({ ...VALID, SHOPIFY_APP_URL: "nope", BILLING_TEST: "maybe" });

    expect(problems.join("\n")).not.toContain(VALID.SHOPIFY_API_SECRET);
  });

  it("requires an absolute https app URL", () => {
    for (const url of ["example.com", "/app", "http://example.com", "ftp://example.com"]) {
      expect(validateEnv({ ...VALID, SHOPIFY_APP_URL: url })).toEqual([
        expect.stringContaining("SHOPIFY_APP_URL"),
      ]);
    }
  });

  it("allows plain http for a local host only", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
      expect(validateEnv({ ...VALID, SHOPIFY_APP_URL: url })).toEqual([]);
    }
  });

  it("requires at least one scope", () => {
    expect(validateEnv({ ...VALID, SCOPES: " , ," })).toEqual([expect.stringContaining("SCOPES")]);
  });

  it("rejects a billing flag that is not true or false", () => {
    // BILLING_ENABLED=1 used to read as false and left the paid route open.
    expect(validateEnv({ ...VALID, BILLING_ENABLED: "1", BILLING_TEST: "yes" })).toEqual([
      expect.stringContaining("BILLING_ENABLED"),
      expect.stringContaining("BILLING_TEST"),
    ]);
  });
});

describe("assertValidEnv", () => {
  it("throws one error listing every problem", () => {
    expect(() =>
      assertValidEnv({ SHOPIFY_APP_URL: "http://example.com", BILLING_TEST: "on" }),
    ).toThrowError(/Missing required[\s\S]*SHOPIFY_APP_URL must use https[\s\S]*BILLING_TEST/);
  });

  it("passes a valid configuration", () => {
    expect(() => assertValidEnv(VALID)).not.toThrow();
  });
});

describe("parseBooleanFlag", () => {
  it("reads true and false in any case", () => {
    expect(parseBooleanFlag("true")).toBe(true);
    expect(parseBooleanFlag(" TRUE ")).toBe(true);
    expect(parseBooleanFlag("False")).toBe(false);
  });

  it("returns undefined when unset or blank and null when unrecognised", () => {
    expect(parseBooleanFlag(undefined)).toBeUndefined();
    expect(parseBooleanFlag("  ")).toBeUndefined();
    expect(parseBooleanFlag("1")).toBeNull();
    expect(parseBooleanFlag("yes")).toBeNull();
  });
});

describe("parseScopes", () => {
  it("splits on commas and drops blanks", () => {
    expect(parseScopes(" read_products , write_products,,")).toEqual([
      "read_products",
      "write_products",
    ]);
    expect(parseScopes(undefined)).toEqual([]);
  });
});
