import type { ActionFunctionArgs } from "@remix-run/node";

import db from "~/db.server";
import { handleWebhook, prismaWebhookStore } from "~/lib/webhook-handlers.server";
import { authenticate } from "~/shopify.server";

// Single endpoint for every registered webhook topic. authenticate.webhook
// verifies the HMAC signature before this runs; an invalid signature never
// reaches the handlers (the package returns 401 itself). Processing lives in
// app/lib/webhook-handlers.server.ts.
export async function action({ request }: ActionFunctionArgs) {
  const { topic, shop, payload, webhookId } = await authenticate.webhook(request);

  return handleWebhook({ topic: String(topic), shop, payload, webhookId }, prismaWebhookStore(db));
}
