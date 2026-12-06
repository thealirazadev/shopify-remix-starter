# API Contracts: shopify-remix-starter

This documents every route the app exposes, the webhooks it consumes, and the Admin GraphQL operations the sample page runs. Authentication for embedded routes is via Shopify **session token** (JWT issued by App Bridge), validated by `authenticate.admin(request)`. Webhooks authenticate via **HMAC**, validated by `authenticate.webhook(request)`.

## Consistent error format

All JSON error responses (loaders/actions returning errors, webhook failures, billing errors) use one shape:

```json
{
  "error": {
    "code": "INVALID_INPUT",
    "message": "Label must be 100 characters or fewer.",
    "requestId": "req_3b241101-e2bb-4255-8caf-4136c566a962"
  }
}
```

- `code` — stable machine-readable string (`UNAUTHENTICATED`, `INVALID_INPUT`, `NOT_FOUND`, `UPSTREAM_ERROR`, `INTERNAL`).
- `message` — short, friendly, safe to show a user. Never contains a stack trace or secret.
- `requestId` — correlates the user-facing error with the detailed server log line. Always `req_` followed by a random v4 UUID (`crypto.randomUUID`), so ids from different requests do not collide.

Detailed diagnostics (stack, GraphQL `userErrors`, upstream status) are logged via `logger.server.ts`, never returned.

## OAuth routes

### `GET|POST /auth/*` — `auth.$.tsx`
Catch-all that begins and completes OAuth. Delegates entirely to `shopify.authenticate` / the login helper.
- **Auth:** none required (this is where auth is established). The package validates OAuth `state`/nonce.
- **Behavior:** Begins OAuth for a shop, redirects to Shopify's consent screen, receives the callback, exchanges the code for an access token, and persists the session via Prisma session storage.
- **Success:** Redirects into the embedded app (`/app`).
- **Failure:** Redirects back to `/auth/login` with an error, or returns the consistent error format for non-redirect failures.

### `GET|POST /auth/login` — `auth.login/route.tsx`
Non-embedded shop-domain entry form for starting OAuth manually.
- **Auth:** none.
- **Input (POST):** `shop` (myshopify domain). Validated server-side; invalid domains return the form with a field error.
- **Success:** Redirects into OAuth for the given shop.

## Webhook route

### `POST /webhooks` — `webhooks.tsx`
Single endpoint for all webhook topics.
- **Auth:** HMAC via `authenticate.webhook(request)`. Invalid HMAC returns `401` and is logged; no body processing occurs.
- **Dispatch:** The route passes the verified event to `handleWebhook` in `app/lib/webhook-handlers.server.ts`, which picks the action for the `topic`. Unknown topics return `200` (acknowledged, no-op) and are logged at `warn`. Every log line carries `shop`, `topic`, `webhookId` and `requestId`.
- **Shop check:** The HMAC signs the body only, not the `X-Shopify-Shop-Domain` or `X-Shopify-Topic` headers. Before a topic deletes data, the handler checks that the signed body names the header's shop (`myshopify_domain` for `app/uninstalled`, `shop_domain` for `shop/redact`, compared case-insensitively). A delivery that fails the check is logged at `warn`, acknowledged with `200` (a retry cannot change a signed body) and changes nothing.
- **Response:** `200` with an empty body once handled or deliberately ignored. A processing failure that should be retried returns `500` with the consistent error format: `{ "error": { "code": "INTERNAL", "message": "Webhook processing failed.", "requestId": "..." } }`.

Topics, all subscribed in `shopify.app.toml` (nothing registers them per shop at install, so each event is delivered once):

| Topic | Purpose | Handler action |
| --- | --- | --- |
| `APP_UNINSTALLED` (`app/uninstalled`) | Shop removed the app. | Delete all `Session` rows for the shop; log the uninstall. |
| `APP_SCOPES_UPDATE` (`app/scopes_update`) | Granted scopes changed. | Write the payload's `current` scope list onto the shop's sessions. A payload without a list of strings in `current` is logged at `warn` and acknowledged without a write. |
| `CUSTOMERS_DATA_REQUEST` (`customers/data_request`) | GDPR data request. | Log and acknowledge; no PII stored by default. |
| `CUSTOMERS_REDACT` (`customers/redact`) | GDPR delete customer. | Log and acknowledge; delete any customer-linked data if present. |
| `SHOP_REDACT` (`shop/redact`) | GDPR delete shop, 48h after uninstall. | Delete any remaining shop data (`ShopSetting`, sessions) in one transaction. |

### Example payload — `app/uninstalled`

Headers (subset):
```
X-Shopify-Topic: app/uninstalled
X-Shopify-Hmac-Sha256: <base64 hmac>
X-Shopify-Shop-Domain: example-shop.myshopify.com
X-Shopify-Webhook-Id: 1a2b3c4d-0000-0000-0000-000000000000
```
Body:
```json
{
  "id": 954889,
  "name": "Example Shop",
  "myshopify_domain": "example-shop.myshopify.com",
  "domain": "example-shop.com"
}
```

### Example payload — `customers/redact`
```json
{
  "shop_id": 954889,
  "shop_domain": "example-shop.myshopify.com",
  "customer": { "id": 191167, "email": "buyer@example.com" },
  "orders_to_redact": [299938, 280263]
}
```

## Embedded route loaders and actions (sample admin page)

### `app.tsx` — embedded layout
- **loader:** Calls `authenticate.admin(request)`. On failure the package redirects into OAuth. Returns `apiKey` (from `SHOPIFY_API_KEY`) for App Bridge and nav data.
- **Auth:** session token required.

### `app._index.tsx` — sample page

**loader**
- **Auth:** `authenticate.admin(request)`.
- **Reads:** shop name and first products via the `ShopAndProducts` query; the shop's `ShopSetting.label` from Prisma (empty string if none).
- **Returns:**
```json
{
  "shopName": "Example Shop",
  "products": [{ "id": "gid://shopify/Product/1", "title": "Widget", "status": "ACTIVE" }],
  "label": "current label value"
}
```
- **Error:** GraphQL/DB failure returns `{ "error": { "code": "UPSTREAM_ERROR", "message": "Could not load shop data. Try again.", "requestId": "..." } }` and the page shows a `Banner`.

**action** (two form intents, chosen by the `intent` field)

`intent=saveLabel` (the default when `intent` is absent): update the example setting.
- **Auth:** `authenticate.admin(request)`.
- **Input:** `label` (string). Server-side validation: required, trimmed length 1 to 100.
- **Writes:** Upserts `ShopSetting` for the shop (Prisma only; no Admin API call).
- **Success:** `{ "ok": true, "intent": "saveLabel", "label": "..." }`; the page shows a success `Banner`.
- **Failure:** `{ "ok": false, "intent": "saveLabel", "fieldError": "..." }` with `400` (invalid input) or `500` (database error); the field shows the message.

`intent=renameProduct`: rename one of the listed products through the Admin API.
- **Auth:** `authenticate.admin(request)`; needs the `write_products` scope.
- **Input:** `productId` (a `gid://shopify/Product/<id>`) and `title` (trimmed, 1 to 255 characters), checked by `parseProductTitleInput` in `app/lib/product-title.ts`.
- **Writes:** Runs the `UpdateProductTitle` mutation below.
- **Success:** `{ "ok": true, "intent": "renameProduct", "product": { "id": "...", "title": "..." } }`; the row shows "Saved to Shopify." and the loader revalidates.
- **Failure:** `{ "ok": false, "intent": "renameProduct", "fieldError": "..." }` with `400` for invalid input or a `userErrors` entry (its first message is shown), or `502` when the Admin API call fails. The full `userErrors` array and any GraphQL errors are logged with the request id.

The form actions return a field-level `fieldError` rather than the `{ "error": ... }` envelope, because each message belongs to one form field.

### `app.additional.tsx`
- **loader:** `authenticate.admin(request)` only; returns static/demo content. Demonstrates App Bridge navigation.

## Admin GraphQL operations used by the sample page

### Query: `ShopAndProducts` (loader read)
```graphql
query ShopAndProducts($first: Int!) {
  shop {
    name
    myshopifyDomain
  }
  products(first: $first) {
    edges {
      node {
        id
        title
        status
      }
    }
  }
}
```
Variables: `{ "first": 5 }`.

### Mutation: `UpdateProductTitle` (action write, `intent=renameProduct`)
```graphql
mutation UpdateProductTitle($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product {
      id
      title
    }
    userErrors {
      field
      message
    }
  }
}
```
Variables: `{ "product": { "id": "gid://shopify/Product/1", "title": "New title" } }`.
- Always inspect `userErrors`. A non-empty `userErrors` array is treated as `INVALID_INPUT` and its first message is surfaced to the user; the full array is logged.

## Billing (gated routes)
- Gated routes authenticate with `authenticateWithBilling(request)` from `app/lib/billing.server.ts` instead of `authenticate.admin`, in the loader **and** the action. React Router runs an action without its loader on a form post or fetcher submit, so a loader-only check would let a shop without the plan call the action. `app/lib/billing-gate.test.ts` fails if a route that imports the billing helper still calls `authenticate.admin` directly.
- A shop without an active subscription is redirected to Shopify's managed confirmation URL. On approval Shopify redirects back and the check passes.
- Billing is config-toggleable so the starter installs without forcing a charge. Which routes are gated is stated in code comments and here; by default none are hard-gated in the starter (the scaffold shows the pattern on a demo route).
- Billing requests are test charges unless `NODE_ENV=production`; `BILLING_TEST=true` or `false` decides explicitly (`app/lib/billing-mode.ts`).
