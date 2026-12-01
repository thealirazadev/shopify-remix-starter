import { parseBooleanFlag } from "./env";

// Whether billing requests are test charges. Pure so it is unit-testable
// without importing the Shopify config.
//
// BILLING_TEST=true or BILLING_TEST=false (any case) decides explicitly.
// Without it, charges are test charges everywhere except NODE_ENV=production,
// so a development or staging install never bills a real merchant by
// accident. A value that is neither true nor false is rejected at startup by
// app/lib/env.ts; if one reaches this function anyway it fails safe to test
// charges, because a typo must never turn into a real charge.
export function isTestBilling(env: Record<string, string | undefined> = process.env): boolean {
  const flag = parseBooleanFlag(env.BILLING_TEST);

  if (flag === null) {
    return true;
  }

  if (flag !== undefined) {
    return flag;
  }

  return env.NODE_ENV !== "production";
}
