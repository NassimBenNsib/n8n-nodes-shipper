# n8n-nodes-shipper

![n8n-nodes-shipper: Shipper orders and shipping in your n8n workflows](https://raw.githubusercontent.com/NassimBenNsib/n8n-nodes-shipper/main/assets/banner.png)

> **Unofficial: not affiliated with, endorsed by, or supported by Shipper.**
> The Shipper name and logo belong to their owner and are used here only to identify the service this node connects to.

An [n8n](https://n8n.io) community node for [Shipper](https://shipper.network), the dropshipping and delivery platform for Tunisia, Algeria and Morocco. Create, track and cancel orders, read your product catalogue and delivery addresses, pull dashboard reports, and start workflows when an order or shipment changes status.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Trigger](#trigger)
- [Rate limits](#rate-limits)
- [Limitations](#limitations)
- [Development](#development)

## Installation

Requires **n8n 1.85 or newer** with community nodes enabled.

In n8n, go to **Settings → Community Nodes → Install** and enter `n8n-nodes-shipper`.
See the [n8n community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for details.

## Credentials

1. In your Shipper dashboard, open **Integrations → API** and generate an API key. Keep it secret.
2. In n8n, create a **Shipper API** credential and paste the key.

The connection test lists the supported countries. Shipper refuses a wrong key (HTTP 401, *Unauthenticated*), which fails the test.

Shipper has no test mode: every order you create with the node is a real order.

## Operations

Errors from Shipper show its own message, with the field errors for invalid input, for example *"Shipper: The given data was invalid. address.phone1: …"*. Input is checked before Shipper is called, so a typo fails fast. With **Continue On Fail**, the item gets `error` and `description` instead.

### Order → Create

Creates an order and returns its `id`.

| Field | Rule |
|---|---|
| Recipient Name | required; Shipper splits it into first and last name |
| Phone, Address | required |
| Country Code | two letters: `TN`, `DZ` or `MA` |
| Products | at least one: **Product ID** (product or variant UUID from Product → Get Many), **Quantity** (whole number, at least 1) and optionally **Total Price** of the line |

Options:
- **Governorate / State** and **Delegation / City:** exact names from **Geography → List Divisions**.
- **Address Line 2**, **Phone 2**, **Store Name**.
- **Cash on Delivery** (on by default) and **Shipping Total** (what the customer pays for shipping).
- **Phone Confirmation:** Shipper calls the customer to confirm before shipping.
- **Auto Fulfill:** send the order straight to fulfilment instead of creating a draft.
- **External Order ID** and **External Order URL:** your own reference and a link back to your system, shown in the Shipper dashboard.

### Order → Get

Returns an order with its shipments and tracking.

### Order → Get Many

Lists orders. Filters: **Start Date**, **End Date**, **Search** (order ID, customer name or phone) and **Shipment Status** (for example `delivered`). Turn on **Return All** to read every page, or set a **Limit**.

Dates accept `2026-12-01`, `2026-12-01 08:00:00` or a full ISO date such as `2026-12-01T08:00:00+01:00`. Without an offset, Shipper reads them as UTC. An end date at midnight, which is what n8n's date picker gives, includes that whole day.

### Order → Cancel

Cancels an order and its shipments while it is still awaiting phone confirmation or packaging. Returns `order_id`, `success` and `canceled_shipments`. Shipper refuses to cancel an order that has already shipped, and the node shows Shipper's reason.

### Product → Get / Get Many

Reads your product catalogue, with variants and stock. **Get Many** can search by name or SKU. Turn on **Include Pictures** to get the image URLs too. Shipper sends pictures for at most 30 different products a day (150 per 30 days) per organization; past that the request still works, without pictures, so save the links on your side.

### Geography → List Countries / List Divisions

**List Countries** returns the supported countries and their address levels. **List Divisions** returns the governorates (level 1) or delegations and cities (level 2) of a country, one item each, with `country`, `id`, `name`, `level` and `parent_id`. Set **Parent ID** to list only the delegations of one governorate. Use these names in **Order → Create**.

### Report

The figures of your Shipper dashboard, with optional **Start Date**, **End Date** and **Retailer Product ID** filters. Without dates you get all-time figures. Shipper caches report answers for up to 5 minutes.

| Operation | Returns |
|---|---|
| Get Overview | Revenue, expenses and profit of shipments by status |
| Get Delivery Stats | Shipment counts by status, failure reasons and delivery speed |
| Get Confirmation Stats | Lead and delivery figures for orders confirmed by Shipper's confirmation service |
| Get In-House Confirmation Stats | The same figures for orders you confirmed yourself |
| Get Product Performance | One item per product, with shipment, delivery and confirmation figures; **Sort By** picks the figure to sort by |

## Trigger

**Shipper Trigger** starts a workflow when an order or shipment changes status (`order.status_changed`, `shipment.status_changed`).

1. Add a **Shipper Trigger** node with your Shipper credential and pick the events.
2. Activate the workflow.

The trigger registers its webhook with Shipper by itself when the workflow is activated, and removes it when the workflow is deactivated. You don't need to do anything in the Shipper dashboard.

- **HTTPS is required.** Shipper only sends to HTTPS addresses. If n8n runs on your own machine, set `WEBHOOK_URL` to a public HTTPS address, or use a tunnel while testing. Activation fails with a clear message otherwise.
- **At most 5 webhooks per API key.** Each active Shipper Trigger uses one, and so does listening for a test event. Use a separate API key if you need more. Before registering, the trigger removes older Shipper webhooks of its own URL (for example left behind after a workflow import), so they don't use up the slots.
- **Signed deliveries.** The trigger creates a random secret for its webhook and checks the `X-Shipper-Signature` header (HMAC-SHA256 of the body) of every call. A call without a valid signature gets 401 and does not start the workflow.
- **Disabled webhooks are replaced.** Shipper disables a webhook after 3 failed deliveries in a row. When n8n checks the webhook (for example after a restart or on reactivation), the trigger replaces a disabled one.

The workflow gets one item per delivery: `event`, `timestamp`, `order_id`, `status`, `previous_status` and, for shipments, `shipment_uuid`. Turn on **Include Order Details** to also get the full order (`order`). If that lookup fails, the workflow still runs, with `order: null` and `order_error`, so that Shipper never counts the delivery as failed.

| Situation | Response to Shipper | Workflow |
|---|---|---|
| Valid signature, selected event | 200 | Runs |
| Valid signature, event not selected or unreadable body | 200 | Does not run |
| Missing or wrong signature | 401 | Does not run |

## Rate limits

Shipper allows 60 requests a minute per API key, with lower limits for writes (30 a minute), cancellations (20 a minute) and reports (12 a minute, shared by all five reports). Above that Shipper answers 429.

- **Return All** and large limits read one page (100 orders or products, 50 product-performance rows) per request. When Shipper answers 429 in the middle, the node waits a minute and asks for the same page again, up to 3 times, so it keeps what it already read. A long read can therefore take several minutes: about 6,000 orders, or 600 product-performance rows, fit in one minute.
- Other operations run once per input item and show the 429 error. For large batches, use the **Loop Over Items** node with a **Wait**, or **Retry On Fail** with a wait between tries.

## Limitations

- Supported: the retailer Open API (orders, products, geography, reports, webhooks).
- Not supported: the Shipper supplier GraphQL API (adding or updating supplier products).
- Not yet tested against the live Shipper API with a real key; requests follow Shipper's API documentation.

## Development

```bash
npm install
npm run dev     # starts n8n locally with this node loaded
npm test        # unit tests
npm run lint    # n8n community-node rules (strict)
npm run build
```

Releases are published from GitHub Actions with npm provenance (`.github/workflows/publish.yml`), as n8n requires for community nodes. One-time setup: add an npm Trusted Publisher for this repository, or an `NPM_TOKEN` secret. Then run `npm run release`.

## License

[MIT](LICENSE.md)
