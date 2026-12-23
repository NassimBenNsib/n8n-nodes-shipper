import {
	NodeApiError,
	type IDataObject,
	type IExecuteFunctions,
	type IHookFunctions,
	type IHttpRequestMethods,
	type IWebhookFunctions,
	type JsonObject,
	sleep,
} from 'n8n-workflow';
import { BASE_URL, CREDENTIAL_NAME, errorBody, errorMessage, errorStatus } from './GenericFunctions';

type Context = IExecuteFunctions | IWebhookFunctions | IHookFunctions;

/**
 * Calls Shipper with the credential's key. A refused request throws a
 * NodeApiError carrying Shipper's own message, the 422 field errors, and the
 * HTTP status as httpCode.
 */
export async function shipperRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
): Promise<unknown> {
	try {
		return await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL_NAME, {
			method,
			url: `${BASE_URL}${path}`,
			body,
			qs,
			json: true,
		});
	} catch (error) {
		const response = errorBody(error);
		const parsed = errorMessage(response);
		if (parsed === undefined) throw new NodeApiError(this.getNode(), error as JsonObject);
		const status = errorStatus(error);
		// Built from Shipper's body: re-wrapping the caught NodeApiError would hand
		// back the original and drop this message.
		const apiError = new NodeApiError(this.getNode(), response as JsonObject, {
			message: parsed.message,
			description: parsed.description,
			httpCode: status === undefined ? undefined : String(status),
		});
		// Without a description NodeApiError repeats Shipper's message there.
		apiError.description = parsed.description ?? null;
		throw apiError;
	}
}

const RATE_LIMIT_RETRIES = 3;
// Shipper's limits are per minute: past a 429, the next minute starts within this wait.
const RATE_LIMIT_WAIT_MS = 61_000;

/** One page; on a 429 it waits and asks again, so a long read keeps the pages it has. */
async function shipperPage(this: IExecuteFunctions, path: string, qs: IDataObject): Promise<unknown> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await shipperRequest.call(this, 'GET', path, undefined, qs);
		} catch (error) {
			// shipperRequest throws NodeApiError, which this hands back unchanged.
			if (errorStatus(error) !== 429 || attempt >= RATE_LIMIT_RETRIES) throw new NodeApiError(this.getNode(), error as JsonObject);
			await sleep(RATE_LIMIT_WAIT_MS);
		}
	}
}

/**
 * Reads pages of a list endpoint until it has `limit` entries (or all of them).
 * `entries` picks the array out of a page; `lastPage` says when to stop.
 */
export async function shipperRequestPages(
	this: IExecuteFunctions,
	path: string,
	qs: IDataObject,
	options: {
		returnAll: boolean;
		limit: number;
		perPage: number;
		entries: (page: IDataObject) => IDataObject[];
		lastPage: (page: IDataObject, perPage: number) => number;
	},
): Promise<IDataObject[]> {
	const results: IDataObject[] = [];
	const perPage = options.returnAll ? options.perPage : Math.min(options.perPage, Math.max(1, options.limit));
	for (let page = 1; ; page++) {
		const response = ((await shipperPage.call(this, path, { ...qs, page, per_page: perPage })) ?? {}) as IDataObject;
		const entries = options.entries(response);
		results.push(...entries);
		if (!options.returnAll && results.length >= options.limit) return results.slice(0, options.limit);
		if (entries.length === 0 || page >= options.lastPage(response, perPage)) return results;
	}
}
