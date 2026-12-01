import { describe, expect, it } from "vitest";

import { isTestBilling } from "./billing-mode";

describe("isTestBilling", () => {
  it("uses test charges outside production", () => {
    expect(isTestBilling({})).toBe(true);
    expect(isTestBilling({ NODE_ENV: "development" })).toBe(true);
    expect(isTestBilling({ NODE_ENV: "test" })).toBe(true);
  });

  it("uses real charges in production", () => {
    expect(isTestBilling({ NODE_ENV: "production" })).toBe(false);
  });

  it("lets BILLING_TEST override the environment either way", () => {
    expect(isTestBilling({ NODE_ENV: "production", BILLING_TEST: "true" })).toBe(true);
    expect(isTestBilling({ NODE_ENV: "development", BILLING_TEST: "false" })).toBe(false);
  });

  it("accepts true and false in any case and with surrounding whitespace", () => {
    expect(isTestBilling({ NODE_ENV: "production", BILLING_TEST: " TRUE " })).toBe(true);
    expect(isTestBilling({ NODE_ENV: "development", BILLING_TEST: "False" })).toBe(false);
  });

  it("treats a blank BILLING_TEST as unset", () => {
    expect(isTestBilling({ NODE_ENV: "development", BILLING_TEST: "" })).toBe(true);
    expect(isTestBilling({ NODE_ENV: "production", BILLING_TEST: "  " })).toBe(false);
  });

  it("falls back to test charges for an unrecognised BILLING_TEST value", () => {
    // A production deploy with BILLING_TEST=1 or yes meant "test"; it used to
    // be ignored, which created real charges.
    for (const value of ["yes", "1", "ture"]) {
      expect(isTestBilling({ NODE_ENV: "production", BILLING_TEST: value })).toBe(true);
    }
  });
});
