import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IDataObject } from 'n8n-workflow';

export const CREDENTIAL_NAME = 'shipperApi';
export const BASE_URL = 'https://server.shipper.network/api/v1';
export const WEBHOOK_EVENTS = ['order.status_changed', 'shipment.status_changed'] as const;

type Item = { id?: string; quantity?: number; totalPrice?: number };

export type OrderInput = {
	name: string;
	phone1: string;
	address1: string;
	country: string;
	items: { item?: Item[] };
	options: {
		phone2?: string;
		address2?: string;
		division1?: string;
		division2?: string;
		shippingTotal?: number;
		isCod?: boolean;
		autoFulfill?: boolean;
		withConfirmation?: boolean;
		storeName?: string;
		externalOrderId?: string;
		externalOrderUrl?: string;
	};
};

export type ReportFilters = { startDate?: string; endDate?: string; retailerProductId?: number };

function fail(message: string): never {
	throw new Error(`Shipper: ${message}`);
}

function text(value: unknown): string {
	return String(value ?? '').trim();
}

function required(label: string, value: unknown): string {
	const trimmed = text(value);
	if (trimmed === '') fail(`${label} is required`);
	return trimmed;
}

function setIf(target: IDataObject, key: string, value: unknown) {
	const trimmed = text(value);
	if (trimmed !== '') target[key] = trimmed;
}

function hasValue(value: unknown): boolean {
	return value !== undefined && value !== null && String(value).trim() !== '';
}

export function buildOrderBody(input: OrderInput): IDataObject {
	const options = input.options ?? {};
	const country = required('country', input.country).toUpperCase();
	if (!/^[A-Z]{2}$/.test(country)) fail('country must be a two-letter code, like TN, DZ or MA');

	const address: IDataObject = {
		name: required('recipient name', input.name),
		phone1: required('phone', input.phone1),
	};
	setIf(address, 'phone2', options.phone2);
	address.address1 = required('address', input.address1);
	setIf(address, 'address2', options.address2);
	setIf(address, 'division_1', options.division1);
	setIf(address, 'division_2', options.division2);
	address.country = country;

	const lines = input.items?.item ?? [];
	if (lines.length === 0) fail('add at least one product');
	const items = lines.map((line, index) => {
		const item: IDataObject = { id: required(`product ID of item ${index + 1}`, line.id) };
		const quantity = Number(line.quantity ?? 1);
		if (!Number.isInteger(quantity) || quantity < 1) fail(`quantity of item ${index + 1} must be a whole number of at least 1`);
		item.quantity = quantity;
		if (hasValue(line.totalPrice)) {
			const price = Number(line.totalPrice);
			if (!Number.isFinite(price) || price < 0) fail(`total price of item ${index + 1} must be 0 or more`);
			item.total_price = price;
		}
		return item;
	});

	const body: IDataObject = { address, items };
	if (hasValue(options.shippingTotal)) {
		const shipping = Number(options.shippingTotal);
		if (!Number.isFinite(shipping) || shipping < 0) fail('shipping total must be 0 or more');
		body.shipping_total = shipping;
	}
	const flags: Array<[string, unknown, string]> = [
		['is_cod', options.isCod, 'cash on delivery'],
		['auto_fulfill', options.autoFulfill, 'auto fulfill'],
		['with_confirmation', options.withConfirmation, 'phone confirmation'],
	];
	for (const [key, value, label] of flags) {
		const flag = flagValue(value, label);
		if (flag !== undefined) body[key] = flag;
	}
	setIf(body, 'store_name', options.storeName);
	setIf(body, 'external_order_id', options.externalOrderId);
	if (hasValue(options.externalOrderUrl)) {
		const url = text(options.externalOrderUrl);
		if (!/^https?:\/\/\S+$/i.test(url)) fail('external order URL must start with http:// or https://');
		body.external_order_url = url;
	}
	return body;
}

/** A yes/no option; expressions often give "true" or "false" as text. */
function flagValue(value: unknown, label: string): boolean | undefined {
	if (typeof value === 'boolean') return value;
	const word = text(value).toLowerCase();
	if (word === '') return undefined;
	if (word === 'true') return true;
	if (word === 'false') return false;
	return fail(`${label} must be true or false`);
}

export function orderPath(id: unknown): string {
	const value = text(id);
	if (!/^[1-9]\d*$/.test(value)) fail('order ID must be a positive whole number');
	return `/orders/${value}`;
}

export function productPath(uuid: unknown): string {
	const value = text(uuid);
	if (value === '' || value === '.' || value === '..') fail('product ID is empty or invalid');
	return `/products/${encodeURIComponent(value)}`;
}

/**
 * A date for Shipper's start_date/end_date. A space between date and time is
 * replaced by "T" (also accepted by Shipper), because query strings may encode
 * a space as "+", which Shipper rejects.
 */
export function dateParam(value: unknown, isEnd = false): string | undefined {
	const trimmed = text(value);
	if (trimmed === '') return undefined;
	if (!/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed)) {
		fail(`"${trimmed}" is not a date like 2026-05-14 or 2026-05-14 09:30`);
	}
	// n8n's date picker gives midnight; as an end date that would leave out the
	// chosen day, so send the date alone, which Shipper reads as the whole day.
	const midnight = /^(\d{4}-\d{2}-\d{2})[ T]00:00(:00(\.0+)?)?$/.exec(trimmed);
	if (isEnd && midnight) return midnight[1];
	return trimmed.replace(' ', 'T');
}

export function reportQuery(filters: ReportFilters): IDataObject {
	const query: IDataObject = {};
	const start = dateParam(filters.startDate);
	const end = dateParam(filters.endDate, true);
	if (start) query.start_date = start;
	if (end) query.end_date = end;
	if (hasValue(filters.retailerProductId)) query.retailer_product_id = Number(filters.retailerProductId);
	return query;
}

function isObject(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function flatten(errors: unknown): string[] {
	if (!isObject(errors)) return [];
	return Object.entries(errors).map(([field, messages]) =>
		`${field}: ${Array.isArray(messages) ? messages.map(String).join(' ') : String(messages)}`,
	);
}

/** Shipper's own message (and the 422 field errors or hint) from an error body. */
export function errorMessage(body: unknown): { message: string; description: string | undefined } | undefined {
	if (!isObject(body)) return undefined;
	const message = text(body.message) || text(body.error);
	if (message === '') return undefined;
	const lines = flatten(body.errors);
	if (lines.length === 0 && text(body.hint) !== '') lines.push(text(body.hint));
	return { message: `Shipper: ${message}`, description: lines.length > 0 ? lines.join('\n') : undefined };
}

function parse(value: unknown): IDataObject | undefined {
	if (isObject(value)) return value;
	if (typeof value === 'string') {
		try {
			const parsed: unknown = JSON.parse(value);
			return isObject(parsed) ? parsed : undefined;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

type ErrorLike = { response?: { data?: unknown; status?: unknown }; error?: unknown; cause?: unknown; httpCode?: unknown };

/** The JSON body carried by an error thrown from an n8n HTTP helper, if any. */
export function errorBody(error: unknown): IDataObject | undefined {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && isObject(current); depth++) {
		const candidate = current as ErrorLike;
		const found = parse(candidate.response?.data) ?? parse(candidate.error);
		if (found) return found;
		current = candidate.cause;
	}
	return undefined;
}

/** The HTTP status of an error thrown from an n8n HTTP helper, if known. */
export function errorStatus(error: unknown): number | undefined {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && isObject(current); depth++) {
		const candidate = current as ErrorLike;
		const status = Number(candidate.httpCode ?? candidate.response?.status);
		if (Number.isInteger(status) && status > 0) return status;
		current = candidate.cause;
	}
	return undefined;
}

/** Checks Shipper's X-Shipper-Signature: hex HMAC-SHA256 of the raw body with the webhook secret. */
export function signatureIsValid(rawBody: string | Buffer, header: unknown, secret: string): boolean {
	if (secret === '' || typeof header !== 'string' || !/^[0-9a-f]{64}$/i.test(header.trim())) return false;
	const expected = createHmac('sha256', secret).update(rawBody).digest();
	return timingSafeEqual(expected, Buffer.from(header.trim(), 'hex'));
}

export function countryCode(input: unknown): string {
	const value = String(input ?? '').trim().toUpperCase();
	if (!/^[A-Z]{2}$/.test(value)) throw new Error('Shipper: country code must be two letters, like TN');
	return value;
}
