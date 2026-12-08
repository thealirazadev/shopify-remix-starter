import "./lib/env.server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import {
  ApiVersion,
  AppDistribution,
  BillingInterval,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";

import db from "./db.server";
import { parseBooleanFlag } from "./lib/env";

// Billing is config-toggleable so the starter installs without forcing a
// charge; see app/lib/billing.server.ts. Flip to true to require the demo
// plan on the gated demo route. env.server.ts has already rejected any value
// other than true/false (in any case), so a typo cannot quietly leave the
// gate off.
export const BILLING_ENABLED = parseBooleanFlag(process.env.BILLING_ENABLED) === true;

const DEMO_PLAN = "Demo Monthly";

const shopify = shopifyApp({
  // env.server.ts (imported above) has already thrown at startup if any of
  // these are missing or malformed, so the non-null assertions here are safe.
  apiKey: process.env.SHOPIFY_API_KEY!,
  apiSecretKey: process.env.SHOPIFY_API_SECRET!,
  apiVersion: ApiVersion.January25,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL!,
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(db),
  distribution: AppDistribution.AppStore,
  // The plan is always declared so the config type is concrete; whether it
  // is ever checked is controlled entirely by BILLING_ENABLED in
  // app/lib/billing.server.ts, so the starter never forces a charge unless
  // that flag is turned on.
  billing: {
    [DEMO_PLAN]: {
      lineItems: [
        {
          amount: 5,
          currencyCode: "USD",
          interval: BillingInterval.Every30Days,
        },
      ],
    },
  },
  // Webhook subscriptions live in shopify.app.toml only (app-specific
  // subscriptions, applied by `shopify app deploy`). Registering the same
  // topics per shop in afterAuth as well would deliver each event twice.
  // Token exchange (the embedded auth strategy) is the package default.
  // Apps created on or after 2026-12-01 must use expiring offline tokens.
  // The package stores the refresh token with the session and renews the
  // access token when it is within 5 minutes of expiry, for both
  // authenticate.admin and unauthenticated.admin. Shops installed before
  // this flag keep their non-expiring token until they reinstall.
  future: {
    expiringOfflineAccessTokens: true,
  },
});

export const DEMO_BILLING_PLAN = DEMO_PLAN;

export default shopify;
export const apiVersion = ApiVersion.January25;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const sessionStorage = shopify.sessionStorage;
