# Architecture: shopify-remix-starter

## App flow

The end-to-end lifecycle of the app:

1. **Install / OAuth** — A merchant opens the app from the Partner preview link or the App Store listing. `@shopify/shopify-app-react-router` handles the install: for the embedded app it exchanges the App Bridge session token for an access token (token exchange), and the non-embedded login route falls back to the OAuth redirect and callback. Either way it stores a session.
2. **Session storage** — The session (shop domain, access token, scopes, expiry) is written to the database through the Prisma session storage adapter. Subsequent requests read this session to authenticate Admin API calls.
3. **Embedded app** — After install, the app loads inside Shopify Admin as an embedded app. App Bridge frames it; Polaris provides the UI. Every embedded route authenticates the incoming request with `authenticate.admin(request)`, which validates the session token (JWT) issued by App Bridge.
4. **Admin API** — Authenticated loaders and actions call the Admin GraphQL API using the session's access token to read and write shop data.
5. **Webhooks** — Topics are subscribed in `shopify.app.toml` (app-specific subscriptions, applied by `shopify app deploy`); nothing registers them again per shop after OAuth, so each event arrives once. Shopify sends webhooks (topic + HMAC-signed body) to the app's webhook route. The handler verifies the HMAC, then dispatches by topic. `app/uninstalled` triggers session cleanup. Compliance topics are handled for App Store eligibility.
6. **Billing** — Gated routes authenticate with `authenticateWithBilling(request)` instead of `authenticate.admin(request)`, in the loader and in the action, since React Router runs an action without its loader on a form post or fetcher submit. When billing is enabled, a shop without an active subscription is sent to a managed confirmation URL; on approval Shopify redirects back and the check passes.

## Folder and file tree

```
shopify-remix-starter/
  app/
    entry.server.tsx            Server entry (adds security headers for embedding)
    root.tsx                    Document shell, Polaris styles, error boundary
    routes.ts                   File-based route config (flatRoutes)
    routes/
      _index/
        route.tsx               Landing/redirect route (non-embedded entry)
      app.tsx                   Embedded layout: authenticate.admin, App Bridge + Polaris providers, nav
      app._index.tsx            Sample admin page (products query, productUpdate, label save)
      app.additional.tsx        Second embedded route (demonstrates App Bridge nav)
      app.billing-demo.tsx      Billing-gated demo route (loader and action both gated)
      auth.$.tsx                OAuth begin/callback catch-all (shopify.authenticate)
      auth.login/
        route.tsx               Login form for non-embedded OAuth start
      webhooks.tsx              Single webhook endpoint: HMAC verify + topic dispatch
    shopify.server.ts           shopifyApp() config: API keys, scopes, session storage,
                                billing config (webhook subscriptions are in shopify.app.toml)
    db.server.ts                Prisma client singleton
    lib/
      env.ts                    Environment validation (pure); env.server.ts runs it on import
      logger.server.ts          Structured logger (JSON lines) with credential redaction
      errors.ts                 Shared error shape + request ids
      product-title.ts          Title input parsing + productUpdate response mapping (pure)
      validate-label.ts         Label input validation (pure)
      security-headers.ts       frame-ancestors CSP for documents
      webhook-topics.ts         Topic -> action lookup (pure)
      webhook-handlers.server.ts  Webhook actions against a small store interface
      billing-gate.ts           Billing gate and authenticator wrapper, tested with fakes
      billing-mode.ts           Test-charge decision from NODE_ENV / BILLING_TEST (pure)
      billing.server.ts         authenticateWithBilling (loader and action gate)
  prisma/
    schema.prisma               Session model + ShopSetting example model
    migrations/                 Generated migrations (never hand-edited)
    dev.sqlite                  Local dev database (gitignored)
  docs/                         Planning and handoff documentation
  .env.example                  Environment variable template
  package.json
  package-lock.json             Committed lockfile (pinned versions)
  tsconfig.json
  vite.config.ts
  shopify.app.toml              Shopify CLI app config (scopes, URLs, webhooks)
  eslint.config.js              ESLint flat config with Shopify rules
  .prettierrc                   Prettier config
```

## Tech stack with rationale

- **React Router 7 (framework mode, Vite) + TypeScript** — The loader/action model maps cleanly to Shopify's request-per-page auth, and it is the framework Shopify's current app template uses. `@shopify/shopify-app-react-router` is built for it. Vite gives fast dev and is the current Shopify template default. TypeScript catches integration mistakes early.
- **@shopify/shopify-app-react-router** — Official adapter. Handles OAuth, session token validation, webhook verification, and billing. Avoids reimplementing security-critical code.
- **@shopify/polaris** — Shopify's design system. Using it keeps the app visually consistent with Admin and satisfies App Store review expectations. No custom theme.
- **@shopify/app-bridge-react** — Required to run embedded: framing, navigation, resource pickers, and session token issuance.
- **Prisma + SQLite** — Prisma's session storage adapter is first-class in the Shopify app package. SQLite keeps local dev zero-setup. Prisma fixes the database provider in `prisma/schema.prisma` (`sqlite` here), so moving to PostgreSQL or MySQL means changing that provider and regenerating the migrations; changing `DATABASE_URL` alone does not switch engines.
- **Shopify CLI** — Manages tunneling, environment injection, and `shopify.app.toml` sync during local dev, so contributors do not configure ngrok by hand.
- **Node runtime** — Broad hosting support and the runtime the Shopify packages target.

## Data model (Prisma)

```prisma
// Session is required by the Prisma session storage adapter. Fields match the
// adapter's expected shape; do not rename them. The adapter writes every
// column on each save, so a missing one makes every install fail.
model Session {
  id                  String    @id
  shop                String
  state               String
  isOnline            Boolean   @default(false)
  scope               String?
  expires             DateTime?
  accessToken         String
  userId              BigInt?
  firstName           String?
  lastName            String?
  email               String?
  accountOwner        Boolean   @default(false)
  locale              String?
  collaborator        Boolean?  @default(false)
  emailVerified       Boolean?  @default(false)
  refreshToken        String?
  refreshTokenExpires DateTime?

  // Sessions are looked up and deleted by shop (adapter, uninstall, shop/redact).
  @@index([shop])
}

// Small example model demonstrating a per-shop settings record read and written
// by the sample admin page. Delete or replace when building a real app.
model ShopSetting {
  id        String   @id @default(cuid())
  shop      String   @unique
  label     String   @default("")
  updatedAt DateTime @updatedAt
  createdAt DateTime @default(now())
}
```

## Where state lives

- **Session/auth state** — Database (`Session` table) via Prisma. This is the source of truth for access tokens and scopes. There is no in-memory session cache.
- **App/feature state** — Database (`ShopSetting` and future models), keyed by shop domain.
- **UI/request state** — Held in route loaders/actions per request; the client holds only transient form state. No client-side global store is introduced.
- **Config** — Environment variables (see below) and `shopify.app.toml` for CLI-managed app settings.
- **Shop data of record** — Lives in Shopify, accessed on demand through the Admin GraphQL API; not mirrored locally except where a feature explicitly needs it.

## External dependencies

- **Shopify Admin GraphQL API** — Primary data source for shop, products, and mutations.
- **Shopify OAuth + billing endpoints** — Handled through `@shopify/shopify-app-react-router`.
- **Shopify CLI tunneling service** — Local development only.
- **Database** — SQLite, through Prisma. See the provider note above before pointing it at another engine.

## Required environment variables

| Variable | Purpose |
| --- | --- |
| `SHOPIFY_API_KEY` | App Client ID from the Partner Dashboard. Public; used by App Bridge and OAuth. |
| `SHOPIFY_API_SECRET` | App Client Secret. Secret; used to verify HMAC and exchange OAuth codes. |
| `SCOPES` | Comma-separated access scopes requested at install (for example `read_products,write_products`). |
| `SHOPIFY_APP_URL` | Public HTTPS base URL of the app (tunnel URL in dev, real domain in prod). Used to build OAuth and webhook callback URLs. |
| `DATABASE_URL` | Prisma connection string for the SQLite file (for example `file:./dev.sqlite`). |

Optional: `BILLING_ENABLED` (`true` to gate the billing demo route) and `BILLING_TEST` (`true` or `false` to override the test-charge default, which is test everywhere except `NODE_ENV=production`).

The five required variables are documented with dummy values in `.env.example`, along with the two optional ones. The app fails fast at startup with one error listing every problem: a required variable that is missing or blank, a `SHOPIFY_APP_URL` that is not an absolute `https` URL (plain `http` is allowed only for `localhost`, `127.0.0.1` and `[::1]`), a `SCOPES` value with no scope in it, or a billing flag set to anything other than `true` or `false` (any case). The checks live in `app/lib/env.ts`; `app/lib/env.server.ts` runs them on import.
