import { createBillingAuthenticator, enforceBilling } from "~/lib/billing-gate";
import type { BillingGateConfig } from "~/lib/billing-gate";
import { isTestBilling } from "~/lib/billing-mode";
import { BILLING_ENABLED, DEMO_BILLING_PLAN, authenticate } from "~/shopify.server";

type AdminContext = Awaited<ReturnType<typeof authenticate.admin>>;
type Billing = AdminContext["billing"];

// Config-toggleable billing gate. When BILLING_ENABLED is false (the
// default) every route passes through with no charge, so the starter
// installs without forcing a subscription. Flip the env var and gated routes
// redirect shops without an active subscription to the managed confirmation
// URL. Charges are test charges unless NODE_ENV is production or BILLING_TEST
// says otherwise; see app/lib/billing-mode.ts.
const gateConfig: BillingGateConfig<typeof DEMO_BILLING_PLAN> = {
  enabled: BILLING_ENABLED,
  plan: DEMO_BILLING_PLAN,
  isTest: () => isTestBilling(),
};

/**
 * authenticate.admin plus the billing gate. Use it in BOTH the loader and the
 * action of a gated route: React Router runs an action without its loader, so a
 * loader-only check lets form posts and fetcher submits skip billing.
 */
export const authenticateWithBilling = createBillingAuthenticator(
  (request) => authenticate.admin(request),
  gateConfig,
);

/** The gate on its own, for code that already holds the admin context. */
export async function requireActiveSubscription(billing: Billing): Promise<void> {
  await enforceBilling(billing, gateConfig);
}
