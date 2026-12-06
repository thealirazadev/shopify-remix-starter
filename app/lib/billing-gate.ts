// The billing gate, kept free of the Shopify config import so it can be unit
// tested with fakes. app/lib/billing.server.ts wires it to the real app.
//
// React Router runs a route's action on its own for every form post or fetcher
// submit; the loader does not run first. A route that checks billing only in
// its loader therefore lets a shop without a subscription call the action
// directly. Gated routes should authenticate through authenticateWithBilling
// in both the loader and the action, never through authenticate.admin.

export interface BillingRequireOptions<Plan extends string = string> {
  plans: Plan[];
  isTest: boolean;
  onFailure: (error: unknown) => Promise<Response>;
}

export interface BillingRequestOptions<Plan extends string = string> {
  plan: Plan;
  isTest: boolean;
}

/** The part of the admin context's `billing` object the gate uses. */
export interface BillingClient<Plan extends string = string> {
  require: (options: BillingRequireOptions<Plan>) => Promise<unknown>;
  request: (options: BillingRequestOptions<Plan>) => Promise<never>;
}

export interface BillingGateConfig<Plan extends string = string> {
  /** Whether the gate is on at all (BILLING_ENABLED). */
  enabled: boolean;
  /** The plan a shop must hold to pass. */
  plan: Plan;
  /** Whether checks and requests use test charges; read on every call. */
  isTest: () => boolean;
}

/**
 * Resolves when the shop may continue. Throws when it may not: the redirect
 * Response from `billing.request` that sends the merchant to Shopify's
 * confirmation page (App Bridge headers for fetch and form submissions), or an
 * auth redirect from the package. Callers must let those throws propagate.
 */
export async function enforceBilling<Plan extends string>(
  billing: BillingClient<Plan>,
  config: BillingGateConfig<Plan>,
): Promise<void> {
  if (!config.enabled) {
    return;
  }

  const isTest = config.isTest();

  await billing.require({
    plans: [config.plan],
    isTest,
    onFailure: async () => billing.request({ plan: config.plan, isTest }),
  });
}

/**
 * Wraps an `authenticate.admin`-style function so the returned function
 * authenticates and then enforces billing, returning the same admin context.
 */
export function createBillingAuthenticator<
  Plan extends string,
  Context extends { billing: BillingClient<Plan> },
>(
  authenticateAdmin: (request: Request) => Promise<Context>,
  config: BillingGateConfig<Plan>,
): (request: Request) => Promise<Context> {
  return async function authenticateWithBilling(request: Request): Promise<Context> {
    const context = await authenticateAdmin(request);

    await enforceBilling(context.billing, config);

    return context;
  };
}
