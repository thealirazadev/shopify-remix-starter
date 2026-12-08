# Testing: shopify-remix-starter

## Strategy

The starter favors a small, reliable set of automated checks plus disciplined manual QA against a real development store. Shopify's OAuth, webhooks, and embedded framing are difficult to fully unit test, so the automated layer covers pure logic and contracts, while integration behavior is verified manually against a development store.

### Automated
- **Type checking** — `tsc` catches integration mistakes at the boundary with the Shopify and Prisma types. Treated as a required gate.
- **Lint** — ESLint with the Shopify config enforces conventions and catches common React and React Router mistakes.
- **Unit tests**: Vitest for pure functions: label validation (`validate-label.test.ts`), product title input and `productUpdate` response mapping (`product-title.test.ts`), the test-charge decision (`billing-mode.test.ts`), the error-formatting helper (`errors.test.ts`), the webhook topic dispatch mapping (`webhook-topics.test.ts`), the webhook handlers against a fake store (`webhook-handlers.server.test.ts`), environment validation (`env.test.ts`), logger redaction (`logger.server.test.ts`), the document framing headers (`security-headers.test.ts`), and the billing gate (`billing-gate.test.ts`), which also fails if a route that imports the billing helper calls `authenticate.admin` directly. `session-schema.test.ts` and `session-shop-index.test.ts` check the Prisma schema and migrations against the columns and index the session adapter needs. Mock Prisma and the Shopify `admin` client at the boundary; do not hit the network.
- **Build** — `react-router build` must succeed; a broken build blocks the feature.

### Manual QA
- Use a Shopify development store and the Shopify CLI (`npm run dev`) for OAuth, embedding, and webhook testing.
- Use `npx prisma studio` to inspect `Session` and `ShopSetting` rows.
- Trigger webhooks with the Shopify CLI (`shopify app webhook trigger`) to exercise HMAC verification and topic handling, including `app/uninstalled`. The CLI's sample payloads may name a different shop than the delivery header; the deleting topics then log `webhook shop does not match its payload; ignored` and skip the cleanup, which is the intended guard, so test the cleanup itself through a real uninstall.
- Always test the unhappy paths: wrong input, empty forms, no network, duplicate submit, refresh mid-action, empty states, long inputs.
- Check install end to end: the OAuth round trip, embedded framing and NavMenu navigation, a `Session` row written, webhook deliveries (uninstall and the three compliance topics) returning 200 with the right cleanup, renaming a product from the sample page (and a `userErrors` path, such as a title Shopify rejects), and the billing demo route with `BILLING_ENABLED=true` against a test charge.

## Exact commands

```
npm run lint        # ESLint (Shopify config)
npm run typecheck   # tsc --noEmit
npm run test        # Vitest, run once (CI mode)
npm run build       # react-router build
```

Database setup used by tests and local runs:

```
npx prisma generate         # regenerate client after schema changes
npx prisma migrate deploy   # apply committed migrations
```

## CI

`.github/workflows/ci.yml` runs on every push to `main` and every pull request against `main`, on
Node 22:

1. `npm ci`
2. `npm run prisma:generate`
3. `npm run lint`
4. `npm run typecheck`
5. `npm test` (`vitest run`)
6. `npm run build`

No Shopify credentials are needed; the manual checks above stay outside CI. A change is ready to
merge when all of these pass.
