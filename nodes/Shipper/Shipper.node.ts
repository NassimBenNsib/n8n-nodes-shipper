import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';
import {
	geographyProperties,
	orderProperties,
	productProperties,
	reportProperties,
	resourceProperty,
} from './descriptions';
import {
	buildOrderBody,
	countryCode,
	CREDENTIAL_NAME,
	dateParam,
	orderPath,
	productPath,
	reportQuery,
	type OrderInput,
	type ReportFilters,
} from './GenericFunctions';
import { shipperRequest, shipperRequestPages } from './transport';

const REPORT_PATHS: Record<string, string> = {
	overview: '/dashboard/overview',
	deliveryStats: '/dashboard/delivery-stats',
	confirmationStats: '/dashboard/confirmation-stats',
	internalConfirmationStats: '/dashboard/internal-confirmation-stats',
	productPerformance: '/dashboard/product-performance',
};

function asObject(value: unknown): IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as IDataObject) : {};
}

function asList(value: unknown): IDataObject[] {
	return Array.isArray(value) ? (value as IDataObject[]) : [];
}

const lastPageOf = (page: IDataObject) => Number(asObject(page.pagination).last_page) || 1;

export class Shipper implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Shipper',
		name: 'shipper',
		icon: { light: 'file:shipper.svg', dark: 'file:shipper.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Create and track Shipper orders, list products, and read delivery reports (unofficial)',
		defaults: {
			name: 'Shipper',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		properties: [resourceProperty, ...orderProperties, ...productProperties, ...geographyProperties, ...reportProperties],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const local = <T>(build: () => T): T => {
					try {
						return build();
					} catch (error) {
						throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
					}
				};
				const many = () => ({
					returnAll: this.getNodeParameter('returnAll', i, false) as boolean,
					limit: this.getNodeParameter('limit', i, 50) as number,
				});

				let output: IDataObject[];
				if (resource === 'order' && operation === 'create') {
					const body = local(() =>
						buildOrderBody({
							name: this.getNodeParameter('name', i) as string,
							phone1: this.getNodeParameter('phone1', i) as string,
							address1: this.getNodeParameter('address1', i) as string,
							country: this.getNodeParameter('country', i) as string,
							items: this.getNodeParameter('items', i, {}) as OrderInput['items'],
							options: this.getNodeParameter('options', i, {}) as OrderInput['options'],
						}),
					);
					output = [asObject(await shipperRequest.call(this, 'POST', '/orders', body))];
				} else if (resource === 'order' && (operation === 'get' || operation === 'cancel')) {
					const id = this.getNodeParameter('orderId', i);
					const path = local(() => orderPath(id));
					const response =
						operation === 'get'
							? await shipperRequest.call(this, 'GET', path)
							: await shipperRequest.call(this, 'POST', `${path}/cancel`);
					output = [operation === 'get' ? asObject(response) : { order_id: Number(String(id).trim()), ...asObject(response) }];
				} else if (resource === 'order' && operation === 'getMany') {
					const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
					const qs = local(() => {
						const query: IDataObject = {};
						if (filters.status) query.status = String(filters.status).trim();
						if (filters.search) query.search = String(filters.search).trim();
						const start = dateParam(filters.startDate);
						const end = dateParam(filters.endDate, true);
						if (start) query.start_date = start;
						if (end) query.end_date = end;
						return query;
					});
					output = await shipperRequestPages.call(this, '/orders', qs, {
						...many(),
						perPage: 100,
						entries: (page) => asList(page.data),
						lastPage: lastPageOf,
					});
				} else if (resource === 'product') {
					const options = this.getNodeParameter('productOptions', i, {}) as IDataObject;
					const qs: IDataObject = options.includeImages === true ? { include: 'images' } : {};
					if (operation === 'get') {
						const path = local(() => productPath(this.getNodeParameter('productId', i)));
						output = [asObject(await shipperRequest.call(this, 'GET', path, undefined, qs))];
					} else {
						if (options.search) qs.search = String(options.search).trim();
						output = await shipperRequestPages.call(this, '/products', qs, {
							...many(),
							perPage: 100,
							entries: (page) => asList(page.data),
							lastPage: lastPageOf,
						});
					}
				} else if (resource === 'geography' && operation === 'listCountries') {
					output = asList(await shipperRequest.call(this, 'GET', '/countries'));
				} else if (resource === 'geography' && operation === 'listDivisions') {
					const code = local(() => countryCode(this.getNodeParameter('countryCode', i)));
					const options = this.getNodeParameter('divisionOptions', i, {}) as IDataObject;
					const qs: IDataObject = {};
					if (options.level !== undefined) qs.level = options.level;
					if (options.parentId !== undefined) qs.parent_id = options.parentId;
					const response = asObject(await shipperRequest.call(this, 'GET', `/countries/${code}/divisions`, undefined, qs));
					output = asList(response.divisions).map((division) => ({ country: response.country ?? code, ...division }));
				} else if (resource === 'report' && REPORT_PATHS[operation]) {
					const filters = this.getNodeParameter('reportFilters', i, {}) as ReportFilters;
					const qs = local(() => reportQuery(filters));
					if (operation === 'productPerformance') {
						qs.sort_by = this.getNodeParameter('sortBy', i, 'shipped_orders') as string;
						output = await shipperRequestPages.call(this, REPORT_PATHS[operation], qs, {
							...many(),
							perPage: 50,
							entries: (page) => asList(page.products),
							lastPage: (page, perPage) => Math.max(1, Math.ceil((Number(page.total) || 0) / perPage)),
						});
					} else {
						output = [asObject(await shipperRequest.call(this, 'GET', REPORT_PATHS[operation], undefined, qs))];
					}
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${resource} ${operation}"`, { itemIndex: i });
				}
				for (const json of output) results.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					const json: IDataObject = { error: (error as Error).message };
					const description = (error as NodeApiError).description;
					if (typeof description === 'string' && description !== '') json.description = description;
					results.push({ json, pairedItem: { item: i } });
					continue;
				}
				// Both constructors hand back an error that is already of their type.
				if (error instanceof NodeApiError) {
					error.context.itemIndex = i;
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [results];
	}
}
