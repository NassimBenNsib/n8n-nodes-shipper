import { NodeApiError, NodeOperationError, sleep, type IExecuteFunctions, type JsonObject } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

vi.mock('n8n-workflow', async (original) => ({ ...(await original<typeof import('n8n-workflow')>()), sleep: vi.fn(async () => {}) }));

import { Shipper } from '../nodes/Shipper/Shipper.node';

const node = { name: 'Shipper', type: 'n8n-nodes-shipper.shipper', typeVersion: 1, position: [0, 0] as [number, number], parameters: {} };
const B = 'https://server.shipper.network/api/v1';

const httpError = (status: number, data: unknown) => async () => {
	const axiosError = Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status, data } });
	throw new NodeApiError(node, axiosError as unknown as JsonObject);
};

function run(params: Record<string, unknown>, request: (...args: unknown[]) => Promise<unknown>, continueOnFail = false) {
	const http = vi.fn(request);
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => params[name] ?? fallback,
		getNode: () => node,
		continueOnFail: () => continueOnFail,
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IExecuteFunctions;
	return { result: new Shipper().execute.call(ctx), http };
}

const create = {
	resource: 'order',
	operation: 'create',
	name: 'Omar Ben Ali',
	phone1: '28177188',
	address1: 'Rue de la Liberte',
	country: 'TN',
	items: { item: [{ id: 'uuid-1', quantity: 2 }] },
	options: { autoFulfill: true },
};

const jsonOf = async (result: Promise<unknown>) => ((await result) as Array<Array<{ json: unknown }>>)[0].map((item) => item.json);

describe('Shipper node: orders', () => {
	it('creates an order', async () => {
		const { result, http } = run(create, async () => ({ id: 555 }));
		expect(await jsonOf(result)).toEqual([{ id: 555 }]);
		expect(http).toHaveBeenCalledWith('shipperApi', {
			method: 'POST',
			url: `${B}/orders`,
			json: true,
			qs: undefined,
			body: expect.objectContaining({ items: [{ id: 'uuid-1', quantity: 2 }], auto_fulfill: true }),
		});
	});

	it('stops on invalid input before calling Shipper', async () => {
		const { result, http } = run({ ...create, items: {} }, async () => ({}));
		await expect(result).rejects.toThrow(NodeOperationError);
		await expect(result).rejects.toThrow(/at least one product/);
		expect(http).not.toHaveBeenCalled();
	});

	it("shows Shipper's field errors", async () => {
		const { result } = run(
			create,
			httpError(422, { message: 'The given data was invalid.', errors: { 'address.phone1': ['The phone1 field is required.'] } }),
		);
		await expect(result).rejects.toMatchObject({
			message: 'Shipper: The given data was invalid.',
			description: 'address.phone1: The phone1 field is required.',
			httpCode: '422',
			context: expect.objectContaining({ itemIndex: 0 }),
		});
	});

	it('shows a rejected key without repeating the message', async () => {
		const { result } = run(create, httpError(401, { message: 'Unauthenticated.', status: 401 }));
		await expect(result).rejects.toMatchObject({ message: 'Shipper: Unauthenticated.', description: null });
	});

	it('gets and cancels an order', async () => {
		const get = run({ resource: 'order', operation: 'get', orderId: '555' }, async () => ({ id: 555, status: 'Paid' }));
		expect(await jsonOf(get.result)).toEqual([{ id: 555, status: 'Paid' }]);
		expect(get.http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: `${B}/orders/555` });

		const cancel = run({ resource: 'order', operation: 'cancel', orderId: 555 }, async () => ({ success: true, canceled_shipments: 1 }));
		expect(await jsonOf(cancel.result)).toEqual([{ order_id: 555, success: true, canceled_shipments: 1 }]);
		expect(cancel.http.mock.calls[0][1]).toMatchObject({ method: 'POST', url: `${B}/orders/555/cancel` });
	});

	it('explains an order that cannot be canceled', async () => {
		const { result } = run({ resource: 'order', operation: 'cancel', orderId: 555 }, httpError(422, { error: 'No shipments available to cancel' }));
		await expect(result).rejects.toThrow('Shipper: No shipments available to cancel');
	});

	it('rejects a bad order ID before calling Shipper', async () => {
		const { result, http } = run({ resource: 'order', operation: 'get', orderId: 'abc' }, async () => ({}));
		await expect(result).rejects.toThrow(/order ID/);
		expect(http).not.toHaveBeenCalled();
	});

	it('pages through orders until the limit, with filters', async () => {
		const page = (n: number) => ({
			data: Array.from({ length: 2 }, (_, k) => ({ id: n * 10 + k })),
			pagination: { last_page: 3 },
		});
		const { result, http } = run(
			{ resource: 'order', operation: 'getMany', returnAll: false, limit: 3, filters: { status: 'delivered', startDate: '2026-05-01 09:00' } },
			async (_name, options) => page((options as { qs: { page: number } }).qs.page),
		);
		expect(await jsonOf(result)).toEqual([{ id: 10 }, { id: 11 }, { id: 20 }]);
		expect(http.mock.calls[0][1]).toMatchObject({
			url: `${B}/orders`,
			qs: { status: 'delivered', start_date: '2026-05-01T09:00', page: 1, per_page: 3 },
		});
	});

	it('returns all orders, stopping at the last page', async () => {
		const { result, http } = run({ resource: 'order', operation: 'getMany', returnAll: true }, async (_name, options) => ({
			data: [{ id: (options as { qs: { page: number } }).qs.page }],
			pagination: { last_page: 2 },
		}));
		expect(await jsonOf(result)).toEqual([{ id: 1 }, { id: 2 }]);
		expect(http).toHaveBeenCalledTimes(2);
		expect(http.mock.calls[0][1]).toMatchObject({ qs: { per_page: 100 } });
	});
});

describe('Shipper node: products, geography and reports', () => {
	it('gets a product with pictures', async () => {
		const { http, result } = run(
			{ resource: 'product', operation: 'get', productId: 'uuid-1', productOptions: { includeImages: true } },
			async () => ({ uuid: 'uuid-1' }),
		);
		await result;
		expect(http.mock.calls[0][1]).toMatchObject({ url: `${B}/products/uuid-1`, qs: { include: 'images' } });
	});

	it('searches products', async () => {
		const { http, result } = run(
			{ resource: 'product', operation: 'getMany', returnAll: true, productOptions: { search: 'shirt' } },
			async () => ({ data: [{ uuid: 'a' }], pagination: { last_page: 1 } }),
		);
		expect(await jsonOf(result)).toEqual([{ uuid: 'a' }]);
		expect(http.mock.calls[0][1]).toMatchObject({ url: `${B}/products`, qs: { search: 'shirt', page: 1 } });
	});

	it('lists countries and divisions as items', async () => {
		const countries = run({ resource: 'geography', operation: 'listCountries' }, async () => [{ code: 'TN' }, { code: 'MA' }]);
		expect(await jsonOf(countries.result)).toEqual([{ code: 'TN' }, { code: 'MA' }]);

		const divisions = run(
			{ resource: 'geography', operation: 'listDivisions', countryCode: 'tn', divisionOptions: { level: 2, parentId: 1 } },
			async () => ({ country: 'TN', divisions: [{ id: 10, name: 'Bab El Bhar' }] }),
		);
		expect(await jsonOf(divisions.result)).toEqual([{ country: 'TN', id: 10, name: 'Bab El Bhar' }]);
		expect(divisions.http.mock.calls[0][1]).toMatchObject({ url: `${B}/countries/TN/divisions`, qs: { level: 2, parent_id: 1 } });
	});

	it('reads a report with date filters', async () => {
		const { http, result } = run(
			{ resource: 'report', operation: 'deliveryStats', reportFilters: { startDate: '2026-04-01', endDate: '2026-04-30' } },
			async () => ({ avg_delivery_speed_business_days: 1.6 }),
		);
		expect(await jsonOf(result)).toEqual([{ avg_delivery_speed_business_days: 1.6 }]);
		expect(http.mock.calls[0][1]).toMatchObject({
			url: `${B}/dashboard/delivery-stats`,
			qs: { start_date: '2026-04-01', end_date: '2026-04-30' },
		});
	});

	it('pages through product performance using the total', async () => {
		const { http, result } = run(
			{ resource: 'report', operation: 'productPerformance', returnAll: true, sortBy: 'delivered_orders' },
			async (_name, options) => ({ products: [{ page: (options as { qs: { page: number } }).qs.page }], total: 51 }),
		);
		expect(await jsonOf(result)).toEqual([{ page: 1 }, { page: 2 }]);
		expect(http.mock.calls[0][1]).toMatchObject({ url: `${B}/dashboard/product-performance`, qs: { sort_by: 'delivered_orders', per_page: 50 } });
	});

	it('only sends Sort By for product performance', async () => {
		const { http, result } = run({ resource: 'report', operation: 'overview', sortBy: 'delivered_orders' }, async () => ({}));
		await result;
		expect((http.mock.calls[0][1] as { qs: object }).qs).not.toHaveProperty('sort_by');
	});

	it('waits and retries a page when Shipper rate-limits, keeping the pages already read', async () => {
		vi.mocked(sleep).mockClear();
		let calls = 0;
		const { http, result } = run({ resource: 'order', operation: 'getMany', returnAll: true }, async (_name, options) => {
			calls++;
			if (calls === 2) return await httpError(429, { message: 'Too Many Attempts.' })();
			const page = (options as { qs: { page: number } }).qs.page;
			return { data: [{ id: page }], pagination: { last_page: 2 } };
		});
		expect(await jsonOf(result)).toEqual([{ id: 1 }, { id: 2 }]);
		expect(http.mock.calls.map((c) => (c[1] as { qs: { page: number } }).qs.page)).toEqual([1, 2, 2]);
		expect(sleep).toHaveBeenCalledTimes(1);
	});

	it('gives up after a few rate-limited retries', async () => {
		vi.mocked(sleep).mockClear();
		const { result } = run({ resource: 'order', operation: 'getMany', returnAll: true }, httpError(429, { message: 'Too Many Attempts.' }));
		await expect(result).rejects.toThrow(/Too Many Attempts/);
		expect(sleep).toHaveBeenCalledTimes(3);
	});

	it('keeps the error details with continue on fail', async () => {
		const { result } = run(
			{ resource: 'report', operation: 'overview', reportFilters: { startDate: 'yesterday' } },
			async () => ({}),
			true,
		);
		expect((await jsonOf(result))[0]).toMatchObject({ error: expect.stringMatching(/not a date/) });
	});
});
