import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	countryCode,
	buildOrderBody,
	dateParam,
	errorMessage,
	errorBody,
	orderPath,
	productPath,
	reportQuery,
	signatureIsValid,
	type OrderInput,
} from '../nodes/Shipper/GenericFunctions';

const order = (overrides: Partial<OrderInput> = {}): OrderInput => ({
	name: 'Omar Ben Ali',
	phone1: '28177188',
	address1: 'Rue de la Liberte',
	country: 'TN',
	items: { item: [{ id: '2e97b37a-3118-4905-842c-19706bcf1455', quantity: 1 }] },
	options: {},
	...overrides,
});

describe('buildOrderBody', () => {
	it('builds the minimal order', () => {
		expect(buildOrderBody(order())).toEqual({
			address: { name: 'Omar Ben Ali', phone1: '28177188', address1: 'Rue de la Liberte', country: 'TN' },
			items: [{ id: '2e97b37a-3118-4905-842c-19706bcf1455', quantity: 1 }],
		});
	});

	it('maps every option', () => {
		const body = buildOrderBody(
			order({
				country: 'tn',
				items: { item: [{ id: ' uuid-1 ', quantity: 2, totalPrice: 380 }, { id: 'uuid-2', quantity: 1 }] },
				options: {
					phone2: '98000000',
					address2: 'Apt 3',
					division1: 'Tunis',
					division2: 'Carthage',
					shippingTotal: 9,
					isCod: false,
					autoFulfill: true,
					withConfirmation: true,
					storeName: 'My Store',
					externalOrderId: 'ORD-1',
					externalOrderUrl: 'https://shop.example/orders/1',
				},
			}),
		);
		expect(body).toEqual({
			address: {
				name: 'Omar Ben Ali',
				phone1: '28177188',
				phone2: '98000000',
				address1: 'Rue de la Liberte',
				address2: 'Apt 3',
				division_1: 'Tunis',
				division_2: 'Carthage',
				country: 'TN',
			},
			items: [
				{ id: 'uuid-1', quantity: 2, total_price: 380 },
				{ id: 'uuid-2', quantity: 1 },
			],
			shipping_total: 9,
			is_cod: false,
			auto_fulfill: true,
			with_confirmation: true,
			store_name: 'My Store',
			external_order_id: 'ORD-1',
			external_order_url: 'https://shop.example/orders/1',
		});
	});

	it('requires the recipient fields', () => {
		expect(() => buildOrderBody(order({ name: ' ' }))).toThrow(/name/i);
		expect(() => buildOrderBody(order({ phone1: '' }))).toThrow(/phone/i);
		expect(() => buildOrderBody(order({ address1: '' }))).toThrow(/address/i);
		expect(() => buildOrderBody(order({ country: 'Tunisia' }))).toThrow(/country/i);
	});

	it('checks the items', () => {
		expect(() => buildOrderBody(order({ items: {} }))).toThrow(/at least one product/i);
		expect(() => buildOrderBody(order({ items: { item: [{ id: '', quantity: 1 }] } }))).toThrow(/product ID/i);
		expect(() => buildOrderBody(order({ items: { item: [{ id: 'u', quantity: 0 }] } }))).toThrow(/quantity/i);
		expect(() => buildOrderBody(order({ items: { item: [{ id: 'u', quantity: 1.5 }] } }))).toThrow(/quantity/i);
		expect(() => buildOrderBody(order({ items: { item: [{ id: 'u', quantity: 1, totalPrice: -1 }] } }))).toThrow(/price/i);
	});

	it('checks the shipping total and order URL', () => {
		expect(() => buildOrderBody(order({ options: { shippingTotal: -2 } }))).toThrow(/shipping/i);
		expect(() => buildOrderBody(order({ options: { externalOrderUrl: 'shop.example' } }))).toThrow(/url/i);
	});
});

describe('paths', () => {
	it('accepts positive whole order IDs', () => {
		expect(orderPath(555)).toBe('/orders/555');
		expect(orderPath(' 555 ')).toBe('/orders/555');
	});
	it.each([0, -1, 1.5, 'abc', '', '5/6'])('rejects order ID %j', (id) => {
		expect(() => orderPath(id)).toThrow(/order ID/);
	});
	it('encodes product IDs', () => {
		expect(productPath(' 2e97b37a ')).toBe('/products/2e97b37a');
		expect(productPath('a/b')).toBe('/products/a%2Fb');
		expect(() => productPath('..')).toThrow(/product ID/);
	});
});

describe('dateParam', () => {
	it('passes dates through and avoids spaces in the query', () => {
		expect(dateParam('2026-05-14')).toBe('2026-05-14');
		expect(dateParam('2026-05-14 09:30')).toBe('2026-05-14T09:30');
		expect(dateParam('2026-05-14T09:30:00.000+01:00')).toBe('2026-05-14T09:30:00.000+01:00');
		expect(dateParam('')).toBeUndefined();
		expect(dateParam(undefined)).toBeUndefined();
	});
	it('rejects text that is not a date', () => {
		expect(() => dateParam('yesterday')).toThrow(/date/);
	});

	it('makes a midnight end date from the date picker cover the whole day', () => {
		expect(dateParam('2026-12-01T00:00:00', true)).toBe('2026-12-01');
		expect(dateParam('2026-12-01 00:00', true)).toBe('2026-12-01');
		expect(dateParam('2026-12-01T00:00:00.000', true)).toBe('2026-12-01');
		expect(dateParam('2026-12-01T00:00:00', false)).toBe('2026-12-01T00:00:00');
		expect(dateParam('2026-12-01T00:00:00+01:00', true)).toBe('2026-12-01T00:00:00+01:00');
		expect(dateParam('2026-12-01T18:00:00', true)).toBe('2026-12-01T18:00:00');
	});
});

describe('reportQuery', () => {
	it('builds the shared filters', () => {
		expect(reportQuery({ startDate: '2026-04-01', endDate: '2026-04-30 23:59', retailerProductId: 550 })).toEqual({
			start_date: '2026-04-01',
			end_date: '2026-04-30T23:59',
			retailer_product_id: 550,
		});
		expect(reportQuery({})).toEqual({});
		expect(reportQuery({ startDate: '2026-04-01T00:00:00', endDate: '2026-04-30T00:00:00' })).toEqual({
			start_date: '2026-04-01T00:00:00',
			end_date: '2026-04-30',
		});
	});
});

describe('errorMessage', () => {
	it('reads the usual Shipper error shapes', () => {
		expect(errorMessage({ message: 'Unauthenticated.', status: 401 })).toEqual({ message: 'Shipper: Unauthenticated.', description: undefined });
		expect(errorMessage({ error: 'No shipments available to cancel' })).toEqual({
			message: 'Shipper: No shipments available to cancel',
			description: undefined,
		});
		expect(errorMessage({ error: 'Invalid start_date format.', hint: 'A space must be encoded as %20.' })).toEqual({
			message: 'Shipper: Invalid start_date format.',
			description: 'A space must be encoded as %20.',
		});
		expect(
			errorMessage({ message: 'The given data was invalid.', errors: { 'address.phone1': ['The phone1 field is required.'], items: ['Required.'] } }),
		).toEqual({
			message: 'Shipper: The given data was invalid.',
			description: 'address.phone1: The phone1 field is required.\nitems: Required.',
		});
	});
	it('returns undefined without a message', () => {
		expect(errorMessage({ id: 1 })).toBeUndefined();
		expect(errorMessage('text')).toBeUndefined();
	});
});

describe('errorBody', () => {
	it('finds the body in the usual error shapes', () => {
		const body = { message: 'x' };
		expect(errorBody({ cause: { response: { data: body } } })).toEqual(body);
		expect(errorBody(new Error('socket hang up'))).toBeUndefined();
	});
});

describe('signatureIsValid', () => {
	const secret = 'a'.repeat(64);
	const raw = '{"event":"order.status_changed","data":{"order_id":555}}';
	const sign = (body: string, key = secret) => createHmac('sha256', key).update(body).digest('hex');

	it('accepts the HMAC-SHA256 of the raw body', () => {
		expect(signatureIsValid(raw, sign(raw), secret)).toBe(true);
		expect(signatureIsValid(Buffer.from(raw), sign(raw).toUpperCase(), secret)).toBe(true);
	});
	it('rejects anything else', () => {
		expect(signatureIsValid(raw, sign(`${raw} `), secret)).toBe(false);
		expect(signatureIsValid(raw, sign(raw, 'b'.repeat(64)), secret)).toBe(false);
		expect(signatureIsValid(raw, undefined, secret)).toBe(false);
		expect(signatureIsValid(raw, 'zz', secret)).toBe(false);
		expect(signatureIsValid(raw, sign(raw), '')).toBe(false);
		expect(signatureIsValid(raw, [sign(raw)], secret)).toBe(false);
	});
});

describe('countryCode', () => {
	it('uppercases two letters and rejects anything else', () => {
		expect(countryCode(' tn ')).toBe('TN');
		expect(() => countryCode('TUN')).toThrow(/two letters/);
		expect(() => countryCode('../x')).toThrow(/two letters/);
		expect(() => countryCode(undefined)).toThrow(/two letters/);
	});
});

describe('order flags', () => {
	it('reads "true" and "false" from expressions', () => {
		const body = buildOrderBody(order({ options: { isCod: 'false', autoFulfill: ' TRUE ', withConfirmation: '' } }));
		expect(body.is_cod).toBe(false);
		expect(body.auto_fulfill).toBe(true);
		expect(body).not.toHaveProperty('with_confirmation');
	});

	it('rejects anything else', () => {
		expect(() => buildOrderBody(order({ options: { isCod: 'no' } }))).toThrow(/cash on delivery/i);
	});
});
