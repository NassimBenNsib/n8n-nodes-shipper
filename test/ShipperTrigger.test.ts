import { createHmac } from 'node:crypto';
import { NodeApiError, type IDataObject, type IHookFunctions, type IWebhookFunctions, type JsonObject } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipperTrigger } from '../nodes/ShipperTrigger/ShipperTrigger.node';

const node = { name: 'Shipper Trigger', type: 'n8n-nodes-shipper.shipperTrigger', typeVersion: 1, position: [0, 0] as [number, number], parameters: {} };
const B = 'https://server.shipper.network/api/v1';
const URL = 'https://n8n.example/webhook/abc/webhook';
const EVENTS = ['order.status_changed', 'shipment.status_changed'];
const SECRET = 'c'.repeat(64);

const httpError = (status: number, data: unknown) => async () => {
	const axiosError = Object.assign(new Error('fail'), { isAxiosError: true, response: { status, data } });
	throw new NodeApiError(node, axiosError as unknown as JsonObject);
};

let staticData: IDataObject;
const TEST_URL = 'https://n8n.example/webhook-test/abc/webhook';
const entry = (id: number, events = EVENTS) => ({ id, secret: SECRET, events });

type Hook = { id: number; url: string; events: string[]; status: string };

/** A fake Shipper webhook API. `fail` makes one method throw. */
function shipper(hooks: Hook[], fail: { method?: string; error?: () => Promise<never> } = {}) {
	let next = 100;
	return async (_name: unknown, options: unknown) => {
		const { method, url, body } = options as { method: string; url: string; body?: { url: string; events: string[] } };
		if (fail.method === method && fail.error) return await fail.error();
		if (method === 'GET') return hooks.map((hook) => ({ ...hook }));
		if (method === 'POST') {
			const hook = { id: next++, url: body!.url, events: body!.events, status: 'active' };
			hooks.push(hook);
			return { ...hook };
		}
		const id = Number(url.split('/').pop());
		const index = hooks.findIndex((hook) => hook.id === id);
		if (index < 0) return await httpError(404, { message: 'Not found' })();
		hooks.splice(index, 1);
		return { success: true };
	};
}

function hook(request: (...args: unknown[]) => Promise<unknown>, { url = URL, events = EVENTS } = {}) {
	const http = vi.fn(request);
	const ctx = {
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => url,
		getNodeParameter: (name: string) => (name === 'events' ? events : undefined),
		getNode: () => node,
		logger: { warn: vi.fn() },
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IHookFunctions;
	return { ctx, http, methods: new ShipperTrigger().webhookMethods.default };
}

describe('ShipperTrigger webhook setup', () => {
	beforeEach(() => {
		staticData = {};
	});

	it('registers the webhook with a random secret and remembers it for its URL', async () => {
		const hooks: Hook[] = [];
		const { ctx, http, methods } = hook(shipper(hooks));
		await expect(methods.create.call(ctx)).resolves.toBe(true);
		const post = http.mock.calls.find(([, o]) => (o as { method: string }).method === 'POST')!;
		const options = post[1] as { url: string; body: { url: string; events: string[]; secret: string } };
		expect(options).toMatchObject({ url: `${B}/webhooks`, body: { url: URL, events: EVENTS } });
		expect(options.body.secret).toMatch(/^[0-9a-f]{64}$/);
		expect(staticData).toEqual({ webhooks: { [URL]: { id: 100, secret: options.body.secret, events: EVENTS } } });
	});

	it('removes leftover Shipper webhooks of the same URL before registering, and keeps the others', async () => {
		const hooks: Hook[] = [
			{ id: 1, url: URL, events: EVENTS, status: 'active' },
			{ id: 2, url: URL, events: EVENTS, status: 'disabled' },
			{ id: 3, url: 'https://other.example/hook', events: EVENTS, status: 'active' },
		];
		const { ctx, methods } = hook(shipper(hooks));
		await expect(methods.create.call(ctx)).resolves.toBe(true);
		expect(hooks.map((h) => h.id)).toEqual([3, 100]);
	});

	it('still registers when a leftover cannot be removed', async () => {
		const hooks: Hook[] = [{ id: 1, url: URL, events: EVENTS, status: 'active' }];
		const { ctx, methods } = hook(shipper(hooks, { method: 'DELETE', error: httpError(429, { message: 'Too Many Attempts.' }) }));
		await expect(methods.create.call(ctx)).resolves.toBe(true);
		expect(ctx.logger.warn).toHaveBeenCalled();
	});

	it('fails clearly when Shipper does not return a webhook ID', async () => {
		const { ctx, methods } = hook(async (_n, o) => ((o as { method: string }).method === 'GET' ? [] : { ok: true }));
		await expect(methods.create.call(ctx)).rejects.toThrow(/webhook ID/);
	});

	it('refuses a non-HTTPS n8n URL, as Shipper requires HTTPS', async () => {
		const { ctx, http, methods } = hook(async () => ({}), { url: 'http://localhost:5678/webhook/abc/webhook' });
		await expect(methods.create.call(ctx)).rejects.toThrow(/HTTPS/);
		expect(http).not.toHaveBeenCalled();
	});

	it('finds an active webhook with the same URL and events', async () => {
		staticData = { webhooks: { [URL]: entry(7) } };
		const { ctx, methods } = hook(shipper([{ id: 7, url: URL, events: EVENTS, status: 'active' }]));
		await expect(methods.checkExists.call(ctx)).resolves.toBe(true);
	});

	it('replaces a webhook Shipper disabled or that has other events', async () => {
		staticData = { webhooks: { [URL]: entry(7) } };
		const hooks: Hook[] = [{ id: 7, url: URL, events: EVENTS, status: 'disabled' }];
		const disabled = hook(shipper(hooks));
		await expect(disabled.methods.checkExists.call(disabled.ctx)).resolves.toBe(false);
		expect(hooks).toEqual([]);
		expect(staticData).toEqual({ webhooks: {} });

		staticData = { webhooks: { [URL]: entry(7) } };
		const other = hook(shipper([{ id: 7, url: URL, events: EVENTS, status: 'active' }]), { events: ['order.status_changed'] });
		await expect(other.methods.checkExists.call(other.ctx)).resolves.toBe(false);
	});

	it('starts over even when the old webhook cannot be removed', async () => {
		staticData = { webhooks: { [URL]: entry(7) } };
		const hooks: Hook[] = [{ id: 7, url: URL, events: EVENTS, status: 'disabled' }];
		const { ctx, methods } = hook(shipper(hooks, { method: 'DELETE', error: httpError(429, { message: 'Too Many Attempts.' }) }));
		await expect(methods.checkExists.call(ctx)).resolves.toBe(false);
		expect(staticData).toEqual({ webhooks: {} });
		expect(ctx.logger.warn).toHaveBeenCalled();
	});

	it('leaves the production webhook alone while a test webhook is checked, created and removed', async () => {
		staticData = { webhooks: { [URL]: entry(7) } };
		const hooks: Hook[] = [{ id: 7, url: URL, events: EVENTS, status: 'active' }];
		const test = hook(shipper(hooks), { url: TEST_URL });
		await expect(test.methods.checkExists.call(test.ctx)).resolves.toBe(false);
		await expect(test.methods.create.call(test.ctx)).resolves.toBe(true);
		await expect(test.methods.delete.call(test.ctx)).resolves.toBe(true);
		expect(hooks).toEqual([{ id: 7, url: URL, events: EVENTS, status: 'active' }]);
		expect(staticData).toEqual({ webhooks: { [URL]: entry(7) } });
	});

	it('does not exist without a remembered webhook', async () => {
		const { ctx, http, methods } = hook(async () => []);
		await expect(methods.checkExists.call(ctx)).resolves.toBe(false);
		expect(http).not.toHaveBeenCalled();
	});

	it('removes the webhook, also when Shipper already removed it', async () => {
		staticData = { webhooks: { [URL]: entry(7) } };
		const hooks: Hook[] = [{ id: 7, url: URL, events: EVENTS, status: 'active' }];
		const { ctx, methods } = hook(shipper(hooks));
		await expect(methods.delete.call(ctx)).resolves.toBe(true);
		expect(hooks).toEqual([]);
		expect(staticData).toEqual({ webhooks: {} });

		staticData = { webhooks: { [URL]: entry(8) } };
		const gone = hook(shipper([]));
		await expect(gone.methods.delete.call(gone.ctx)).resolves.toBe(true);
		expect(staticData).toEqual({ webhooks: {} });
	});

	it('reports a failed removal', async () => {
		staticData = { webhooks: { [URL]: entry(7) } };
		const { ctx, methods } = hook(httpError(500, { message: 'Server Error' }));
		await expect(methods.delete.call(ctx)).resolves.toBe(false);
	});
});

describe('ShipperTrigger webhook calls', () => {
	let res: { status: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
	beforeEach(() => {
		staticData = { webhooks: { [URL]: entry(7) } };
		res = { status: vi.fn(), end: vi.fn() };
		res.status.mockReturnValue(res);
	});

	const orderEvent = {
		event: 'order.status_changed',
		timestamp: '2025-01-15T10:30:00.000000Z',
		data: { order_id: 555, status: 'Paid', previous_status: 'Pending' },
	};
	const sign = (raw: string, key = SECRET) => createHmac('sha256', key).update(raw).digest('hex');

	function call(
		raw: string,
		{
			signature = sign(raw),
			events = EVENTS,
			includeOrder = false,
			lookup = async () => ({ id: 555, shipments: [] }) as unknown,
		}: { signature?: string | null; events?: string[]; includeOrder?: boolean; lookup?: () => Promise<unknown> } = {},
	) {
		const http = vi.fn(lookup);
		const ctx = {
			getWorkflowStaticData: () => staticData,
			getRequestObject: () => ({
				rawBody: Buffer.from(raw),
				body: JSON.parse(raw || 'null'),
				headers: signature === null ? {} : { 'x-shipper-signature': signature },
			}),
			getResponseObject: () => res,
			getNodeParameter: (name: string) => (name === 'events' ? events : name === 'options' ? { includeOrder } : undefined),
			getNode: () => node,
			helpers: {
				httpRequestWithAuthentication: http,
				returnJsonArray: (data: object | object[]) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
			},
		} as unknown as IWebhookFunctions;
		return { result: new ShipperTrigger().webhook.call(ctx), http };
	}

	const expectAnswered = (data: Awaited<ReturnType<typeof call>['result']>, code: number) => {
		expect(res.status).toHaveBeenCalledWith(code);
		expect(data.noWebhookResponse).toBe(true);
		expect(data.workflowData).toBeUndefined();
	};

	it('starts the workflow for a correctly signed event', async () => {
		const data = await call(JSON.stringify(orderEvent)).result;
		expect(data.workflowData?.[0][0].json).toEqual({
			event: 'order.status_changed',
			timestamp: '2025-01-15T10:30:00.000000Z',
			order_id: 555,
			status: 'Paid',
			previous_status: 'Pending',
		});
	});

	it('rejects a missing or wrong signature with 401', async () => {
		const raw = JSON.stringify(orderEvent);
		expectAnswered(await call(raw, { signature: null }).result, 401);
		expectAnswered(await call(raw, { signature: sign(raw, 'd'.repeat(64)) }).result, 401);
		expectAnswered(await call(raw, { signature: sign(`${raw} `) }).result, 401);
	});

	it('accepts the secret of the test webhook too', async () => {
		staticData = { webhooks: { [URL]: entry(7), [TEST_URL]: { id: 8, secret: 'e'.repeat(64), events: EVENTS } } };
		const raw = JSON.stringify(orderEvent);
		const data = await call(raw, { signature: sign(raw, 'e'.repeat(64)) }).result;
		expect(data.workflowData?.[0][0].json).toMatchObject({ order_id: 555 });
	});

	it('rejects every call when no secret is remembered', async () => {
		staticData = {};
		expectAnswered(await call(JSON.stringify(orderEvent)).result, 401);
	});

	it('ignores events that were not selected and bodies without an event', async () => {
		expectAnswered(await call(JSON.stringify(orderEvent), { events: ['shipment.status_changed'] }).result, 200);
		expectAnswered(await call(JSON.stringify({ hello: 1 })).result, 200);
	});

	it('adds the order when asked', async () => {
		const { result, http } = call(JSON.stringify(orderEvent), { includeOrder: true });
		const data = await result;
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: `${B}/orders/555` });
		expect(data.workflowData?.[0][0].json).toMatchObject({ order_id: 555, order: { id: 555, shipments: [] } });
	});

	it('still starts the workflow when the order cannot be fetched, so Shipper does not disable the webhook', async () => {
		const data = await call(JSON.stringify(orderEvent), { includeOrder: true, lookup: httpError(429, { message: 'Too Many Attempts.' }) })
			.result;
		expect(data.workflowData?.[0][0].json).toMatchObject({ order_id: 555, order: null, order_error: 'Shipper: Too Many Attempts.' });
	});
});
