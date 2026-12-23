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
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId === undefined || !data.webhookSecret) return false;
				const events = this.getNodeParameter('events', []) as string[];
				const list = await shipperRequest.call(this, 'GET', '/webhooks');
				const found = (Array.isArray(list) ? (list as IDataObject[]) : []).find((hook) => hook.id === data.webhookId);
				if (
					found &&
					found.status === 'active' &&
					found.url === this.getNodeWebhookUrl('default') &&
					sameEvents(found.events, events) &&
					sameEvents(data.webhookEvents, events)
				) {
					return true;
				}
				// Disabled by Shipper (3 failed deliveries), or set up differently: start over.
				if (found) {
					try {
						await shipperRequest.call(this, 'DELETE', `/webhooks/${String(found.id)}`);
					} catch (error) {
						// A leftover webhook is harmless: without its secret, its calls get 401.
						this.logger.warn(`Shipper: could not remove old webhook ${String(found.id)}: ${(error as Error).message}`);
					}
				}
				delete data.webhookId;
				delete data.webhookSecret;
				delete data.webhookEvents;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') ?? '';
				if (!url.startsWith('https://')) {
					throw new NodeOperationError(this.getNode(), 'Shipper only accepts HTTPS webhook URLs', {
						description: `n8n's webhook URL is ${url}. Set WEBHOOK_URL to your public HTTPS address, or use a tunnel while testing.`,
					});
				}
				const events = this.getNodeParameter('events', []) as string[];
				const secret = randomBytes(32).toString('hex');
				const response = asObject(await shipperRequest.call(this, 'POST', '/webhooks', { url, events, secret }));
				if (response.id === undefined) return false;
				const data = this.getWorkflowStaticData('node');
				data.webhookId = response.id;
				data.webhookSecret = secret;
				data.webhookEvents = events;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId !== undefined) {
					try {
						await shipperRequest.call(this, 'DELETE', `/webhooks/${String(data.webhookId)}`);
					} catch (error) {
						if (errorStatus(error) !== 404) return false;
					}
				}
				delete data.webhookId;
				delete data.webhookSecret;
				delete data.webhookEvents;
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
		const secret = String(this.getWorkflowStaticData('node').webhookSecret ?? '');
		const raw = req.rawBody;
		if (!raw || !signatureIsValid(raw, req.headers?.['x-shipper-signature'], secret)) return answer(401);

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
