import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useFetcher } from "@remix-run/react";
import { Banner, BlockStack, Button, Card, Layout, Page, Text } from "@shopify/polaris";

import { authenticateWithBilling } from "~/lib/billing.server";

// Demo gated route: reachable without a subscription while billing is
// disabled (default). Set BILLING_ENABLED=true to require the demo plan;
// shops without it are redirected to the managed confirmation URL.
//
// The loader and the action both go through authenticateWithBilling. Remix
// runs the action on its own for a form post or fetcher submit, so gating
// only the loader would let a shop without the plan call the action directly.
export async function loader({ request }: LoaderFunctionArgs) {
  await authenticateWithBilling(request);

  return json({});
}

export async function action({ request }: ActionFunctionArgs) {
  const { session } = await authenticateWithBilling(request);

  // Stand-in for a paid feature's write. Replace with the real work.
  return json({ ok: true as const, shop: session.shop });
}

export default function BillingDemo() {
  const fetcher = useFetcher<typeof action>();
  const running = fetcher.state !== "idle";

  return (
    <Page title="Billing demo">
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="p">
                This route is gated by the billing helper in app/lib/billing.server.ts, in both its
                loader and its action. It is reachable now because billing is disabled by default;
                set BILLING_ENABLED=true to require the demo subscription.
              </Text>

              {fetcher.data?.ok ? (
                <Banner tone="success" title="Gated action ran">
                  <p>Ran for {fetcher.data.shop}.</p>
                </Banner>
              ) : null}

              <fetcher.Form method="post">
                <Button submit loading={running} disabled={running}>
                  Run gated action
                </Button>
              </fetcher.Form>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
