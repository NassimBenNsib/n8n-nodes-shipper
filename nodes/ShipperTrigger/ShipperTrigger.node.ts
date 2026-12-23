import { randomBytes } from 'node:crypto';
import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';
import { CREDENTIAL_NAME, errorStatus, orderPath, signatureIsValid } from '../Shipper/GenericFunctions';
import { shipperRequest } from '../Shipper/transport';

function sameEvents(a: unknown, b: unknown): boolean {
	if (!Array.isArray(a) || !Array.isArray(b)) return false;
	return [...a].map(String).sort().join(',') === [...b].map(String).sort().join(',');
}

function asObject(value: unknown): IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as IDataObject) : {};
}

interface StoredWebhook {
	id: unknown;
	secret: string;
	events: string[];
}

/** The webhooks this node registered, by n8n webhook URL (test and production apart). */
function rememberedWebhooks(data: IDataObject): Record<string, StoredWebhook> {
	if (typeof data.webhooks !== 'object' || data.webhooks === null || Array.isArray(data.webhooks)) data.webhooks = {};
	return data.webhooks as unknown as Record<string, StoredWebhook>;
}

async function listWebhooks(this: IHookFunctions): Promise<IDataObject[]> {
	const list = await shipperRequest.call(this, 'GET', '/webhooks');
	return Array.isArray(list) ? (list as IDataObject[]) : [];
}

/** Best effort: a webhook left behind is only a used slot, never a reason to fail activation. */
async function removeWebhook(this: IHookFunctions, id: unknown): Promise<void> {
	try {
		await shipperRequest.call(this, 'DELETE', `/webhooks/${String(id)}`);
	} catch (error) {
		if (errorStatus(error) === 404) return;
		this.logger.warn(`Shipper: could not remove webhook ${String(id)}: ${(error as Error).message}`);
	}
}

export class ShipperTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Shipper Trigger',
		name: 'shipperTrigger',
		icon: { light: 'file:shipper.svg', dark: 'file:shipper.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when a Shipper order or shipment changes status (unofficial)',
		defaults: {
			name: 'Shipper Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Activating the workflow registers this webhook in Shipper with a secret, and deactivating removes it. Shipper needs an HTTPS n8n URL and allows 5 webhooks per API key.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: [
					{ name: 'Order Status Changed', value: 'order.status_changed' },
					{ name: 'Shipment Status Changed', value: 'shipment.status_changed' },
				],
				default: ['order.status_changed', 'shipment.status_changed'],
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Include Order Details',
						name: 'includeOrder',
						type: 'boolean',
						default: false,
						description:
							'Whether to fetch the order (shipments, tracking numbers, delivery history, address) and add it as "order". Uses one API call per event.',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') ?? '';
				const hooks = rememberedWebhooks(this.getWorkflowStaticData('node'));
				const stored = hooks[url];
				if (!stored || !stored.secret) return false;
				const events = this.getNodeParameter('events', []) as string[];
				const found = (await listWebhooks.call(this)).find((hook) => hook.id === stored.id);
				if (
					found &&
					found.status === 'active' &&
					found.url === url &&
					sameEvents(found.events, events) &&
					sameEvents(stored.events, events)
				) {
					return true;
				}
				// Disabled by Shipper (3 failed deliveries), or set up differently: start over.
				if (found && found.url === url) await removeWebhook.call(this, found.id);
				delete hooks[url];
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') ?? '';
				if (!url.startsWith('https://')) {
					throw new NodeOperationError(this.getNode(), 'Shipper only accepts HTTPS webhook URLs', {
						description: `n8n's webhook URL is ${url}. Set WEBHOOK_URL to your public HTTPS address, or use a tunnel while testing.`,
					});
				}
				// Webhooks of this URL whose secret is lost only take one of the 5 slots of the key.
				for (const hook of await listWebhooks.call(this)) {
					if (hook.url === url) await removeWebhook.call(this, hook.id);
				}
				const events = this.getNodeParameter('events', []) as string[];
				const secret = randomBytes(32).toString('hex');
				const response = asObject(await shipperRequest.call(this, 'POST', '/webhooks', { url, events, secret }));
				if (response.id === undefined || response.id === null) {
					throw new NodeOperationError(this.getNode(), 'Shipper did not return a webhook ID', {
						description: `Shipper answered: ${JSON.stringify(response).slice(0, 500)}`,
					});
				}
				rememberedWebhooks(this.getWorkflowStaticData('node'))[url] = { id: response.id, secret, events };
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') ?? '';
				const hooks = rememberedWebhooks(this.getWorkflowStaticData('node'));
				const stored = hooks[url];
				if (stored) {
					try {
						await shipperRequest.call(this, 'DELETE', `/webhooks/${String(stored.id)}`);
					} catch (error) {
						if (errorStatus(error) !== 404) return false;
					}
				}
				delete hooks[url];
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();
		const answer = (code: number): IWebhookResponseData => {
			res.status(code).end();
			return { noWebhookResponse: true };
		};

		// The signature covers the exact bytes Shipper sent.
		// Test and production webhooks each have their own secret.
		const secrets = Object.values(rememberedWebhooks(this.getWorkflowStaticData('node'))).map((hook) => String(hook.secret ?? ''));
		const raw = req.rawBody;
		const signature = req.headers?.['x-shipper-signature'];
		if (!raw || !secrets.some((secret) => signatureIsValid(raw, signature, secret))) return answer(401);

		let body: IDataObject;
		try {
			body = asObject(JSON.parse(raw.toString('utf8')));
		} catch {
			return answer(200);
		}
		const events = this.getNodeParameter('events', []) as string[];
		if (typeof body.event !== 'string' || !events.includes(body.event)) return answer(200);

		const item: IDataObject = { event: body.event, timestamp: body.timestamp ?? null, ...asObject(body.data) };
		const { includeOrder = false } = this.getNodeParameter('options', {}) as { includeOrder?: boolean };
		if (includeOrder) {
			// Never fail here: Shipper disables a webhook after 3 failed deliveries.
			try {
				item.order = asObject(await shipperRequest.call(this, 'GET', orderPath(item.order_id)));
			} catch (error) {
				item.order = null;
				item.order_error = (error as Error).message;
			}
		}
		return { workflowData: [this.helpers.returnJsonArray([item])] };
	}
}
