import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { BillingClient, BillingGateConfig } from "./billing-gate";
import { createBillingAuthenticator, enforceBilling } from "./billing-gate";

const PLAN = "Demo Monthly";

function fakeBilling(hasPlan: boolean) {
  const redirect = new Response(null, { status: 302, headers: { Location: "/confirm" } });
  const billing = {
    require: vi.fn<BillingClient["require"]>(async (options) => {
      if (!hasPlan) {
        throw await options.onFailure(new Error("Billing check failed"));
      }

      return { hasActivePayment: true };
    }),
    request: vi.fn<BillingClient["request"]>(async () => {
      throw redirect;
    }),
  };

  return { billing, redirect };
}

function config(overrides: Partial<BillingGateConfig> = {}): BillingGateConfig {
  return { enabled: true, plan: PLAN, isTest: () => true, ...overrides };
}

describe("enforceBilling", () => {
  it("does nothing while billing is disabled", async () => {
    const { billing } = fakeBilling(false);

    await expect(enforceBilling(billing, config({ enabled: false }))).resolves.toBeUndefined();
    expect(billing.require).not.toHaveBeenCalled();
    expect(billing.request).not.toHaveBeenCalled();
  });

  it("passes a shop that holds the plan", async () => {
    const { billing } = fakeBilling(true);

    await expect(enforceBilling(billing, config())).resolves.toBeUndefined();
    expect(billing.require).toHaveBeenCalledWith(
      expect.objectContaining({ plans: [PLAN], isTest: true }),
    );
    expect(billing.request).not.toHaveBeenCalled();
  });

  it("throws the confirmation redirect for a shop without the plan", async () => {
    const { billing, redirect } = fakeBilling(false);

    await expect(enforceBilling(billing, config({ isTest: () => false }))).rejects.toBe(redirect);
    expect(billing.request).toHaveBeenCalledWith({ plan: PLAN, isTest: false });
  });

  it("reads the test-charge mode on every call", async () => {
    const { billing } = fakeBilling(true);
    const isTest = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);

    await enforceBilling(billing, config({ isTest }));
    await enforceBilling(billing, config({ isTest }));

    expect(billing.require.mock.calls.map(([options]) => options.isTest)).toEqual([true, false]);
  });
});

describe("createBillingAuthenticator", () => {
  it("returns the admin context once billing passes", async () => {
    const { billing } = fakeBilling(true);
    const context = { billing, session: { shop: "demo.myshopify.com" } };
    const authenticateAdmin = vi.fn(async () => context);
    const authenticateWithBilling = createBillingAuthenticator(authenticateAdmin, config());
    const request = new Request("https://app.example/app/billing-demo", { method: "POST" });

    await expect(authenticateWithBilling(request)).resolves.toBe(context);
    expect(authenticateAdmin).toHaveBeenCalledWith(request);
    expect(billing.require).toHaveBeenCalledTimes(1);
  });

  it("gates a form post the same way as a page load", async () => {
    for (const method of ["GET", "POST"]) {
      const { billing, redirect } = fakeBilling(false);
      const authenticateWithBilling = createBillingAuthenticator(
        async () => ({ billing }),
        config(),
      );

      await expect(
        authenticateWithBilling(new Request("https://app.example/app/billing-demo", { method })),
      ).rejects.toBe(redirect);
    }
  });

  it("does not check billing when authentication itself throws", async () => {
    const { billing } = fakeBilling(true);
    const authRedirect = new Response(null, { status: 302 });
    const authenticateWithBilling = createBillingAuthenticator(async () => {
      throw authRedirect;
    }, config());

    await expect(authenticateWithBilling(new Request("https://app.example/app"))).rejects.toBe(
      authRedirect,
    );
    expect(billing.require).not.toHaveBeenCalled();
  });
});

// A route that imports the billing helper is a gated route. If it also
// called authenticate.admin directly, that loader or action would skip the
// gate, which is how a form post ends up bypassing billing.
describe("gated routes", () => {
  const routesDir = join(__dirname, "..", "routes");
  const gatedRoutes = readdirSync(routesDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => ({ file, source: readFileSync(join(routesDir, file), "utf8") }))
    .filter(({ source }) => source.includes("~/lib/billing.server"));

  it("includes the billing demo route", () => {
    expect(gatedRoutes.map(({ file }) => file)).toContain("app.billing-demo.tsx");
  });

  it.each(gatedRoutes.map(({ file, source }) => [file, source]))(
    "%s authenticates only through authenticateWithBilling",
    (_file, source) => {
      expect(source).not.toMatch(/authenticate\.admin\(/);
      expect(source).not.toMatch(/requireActiveSubscription/);
    },
  );
});
