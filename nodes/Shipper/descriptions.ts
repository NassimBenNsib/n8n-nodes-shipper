import type { INodeProperties } from 'n8n-workflow';

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

function returnAllAndLimit(
	resource: string,
	operation: string,
	maxValue: number,
): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			displayOptions: show(resource, [operation]),
			default: false,
			description: 'Whether to return all results or only up to a given limit',
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			displayOptions: {
				show: { resource: [resource], operation: [operation], returnAll: [false] },
			},
			typeOptions: { minValue: 1, maxValue },
			default: 50,
			description: 'Max number of results to return',
		},
	];
}

const dateFields = (what: string): INodeProperties[] => [
	{
		displayName: 'Start Date',
		name: 'startDate',
		type: 'dateTime',
		default: '',
		description: `Only ${what} from this date and time (UTC unless the value has an offset)`,
	},
	{
		displayName: 'End Date',
		name: 'endDate',
		type: 'dateTime',
		default: '',
		description: `Only ${what} up to this date and time (a date alone includes the whole day)`,
	},
];

export const resourceProperty: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Geography', value: 'geography' },
		{ name: 'Order', value: 'order' },
		{ name: 'Product', value: 'product' },
		{ name: 'Report', value: 'report' },
	],
	default: 'order',
};

export const orderProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['order'] } },
		options: [
			{
				name: 'Cancel',
				value: 'cancel',
				action: 'Cancel an order',
				description: 'Cancel an order that is not shipped yet',
			},
			{
				name: 'Create',
				value: 'create',
				action: 'Create an order',
				description: 'Create an order to be delivered',
			},
			{
				name: 'Get',
				value: 'get',
				action: 'Get an order',
				description: 'Get an order with its shipments and tracking',
			},
			{
				name: 'Get Many',
				value: 'getMany',
				action: 'Get many orders',
				description: 'List orders, with filters',
			},
		],
		default: 'create',
	},
	{
		displayName: 'Order ID',
		name: 'orderId',
		type: 'string',
		required: true,
		displayOptions: show('order', ['get', 'cancel']),
		default: '',
		placeholder: '555',
		description: 'The order ID returned when the order was created',
	},
	{
		displayName: 'Recipient Name',
		name: 'name',
		type: 'string',
		required: true,
		displayOptions: show('order', ['create']),
		default: '',
		placeholder: 'Omar Ben Ali',
		description: 'Full name; Shipper splits it into first and last name',
	},
	{
		displayName: 'Phone',
		name: 'phone1',
		type: 'string',
		required: true,
		displayOptions: show('order', ['create']),
		default: '',
		placeholder: '28177188',
	},
	{
		displayName: 'Address',
		name: 'address1',
		type: 'string',
		required: true,
		displayOptions: show('order', ['create']),
		default: '',
		placeholder: 'Rue de la Liberte',
	},
	{
		displayName: 'Country Code',
		name: 'country',
		type: 'string',
		required: true,
		displayOptions: show('order', ['create']),
		default: 'TN',
		description: 'Two-letter code: TN, DZ or MA',
	},
	{
		displayName: 'Products',
		name: 'items',
		type: 'fixedCollection',
		required: true,
		typeOptions: { multipleValues: true },
		placeholder: 'Add Product',
		displayOptions: show('order', ['create']),
		default: {},
		options: [
			{
				displayName: 'Product',
				name: 'item',
				values: [
					{
						displayName: 'Product ID',
						name: 'id',
						type: 'string',
						default: '',
						placeholder: '2e97b37a-3118-4905-842c-19706bcf1455',
						description:
							'Product UUID from Product → Get Many, or the variant UUID for a product with variants',
					},
					{
						displayName: 'Quantity',
						name: 'quantity',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 1,
					},
					{
						displayName: 'Total Price',
						name: 'totalPrice',
						type: 'number',
						typeOptions: { minValue: 0 },
						default: '',
						description: 'Total price of this line. Leave empty for the product price × quantity.',
					},
				],
			},
		],
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: show('order', ['create']),
		default: {},
		options: [
			{ displayName: 'Address Line 2', name: 'address2', type: 'string', default: '' },
			{
				displayName: 'Auto Fulfill',
				name: 'autoFulfill',
				type: 'boolean',
				default: false,
				description: 'Whether to send the order straight to fulfilment instead of creating a draft',
			},
			{
				displayName: 'Cash on Delivery',
				name: 'isCod',
				type: 'boolean',
				default: true,
				description: 'Whether the customer pays on delivery',
			},
			{
				displayName: 'Delegation / City',
				name: 'division2',
				type: 'string',
				default: '',
				description: 'Exact name from Geography → List Divisions (level 2)',
			},
			{
				displayName: 'External Order ID',
				name: 'externalOrderId',
				type: 'string',
				default: '',
				description: 'Your own order reference, shown in the Shipper dashboard',
			},
			{
				displayName: 'External Order URL',
				name: 'externalOrderUrl',
				type: 'string',
				default: '',
				description: 'Link to the order in your system, clickable in the Shipper dashboard',
			},
			{
				displayName: 'Governorate / State',
				name: 'division1',
				type: 'string',
				default: '',
				description: 'Exact name from Geography → List Divisions (level 1)',
			},
			{ displayName: 'Phone 2', name: 'phone2', type: 'string', default: '' },
			{
				displayName: 'Phone Confirmation',
				name: 'withConfirmation',
				type: 'boolean',
				default: false,
				description: 'Whether Shipper calls the customer to confirm before shipping',
			},
			{
				displayName: 'Shipping Total',
				name: 'shippingTotal',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'Shipping cost charged to the customer',
			},
			{ displayName: 'Store Name', name: 'storeName', type: 'string', default: '' },
		],
	},
	...returnAllAndLimit('order', 'getMany', 1000),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		displayOptions: show('order', ['getMany']),
		default: {},
		options: [
			...dateFields('orders created'),
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Order ID, customer name or phone number',
			},
			{
				displayName: 'Shipment Status',
				name: 'status',
				type: 'string',
				default: '',
				placeholder: 'delivered',
				description: 'For example delivered, awaitingpackaging or canceled',
			},
		],
	},
];

export const productProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['product'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get a product',
				description: 'Get a product with its variants and stock',
			},
			{
				name: 'Get Many',
				value: 'getMany',
				action: 'Get many products',
				description: 'List your product catalogue',
			},
		],
		default: 'getMany',
	},
	{
		displayName: 'Product ID',
		name: 'productId',
		type: 'string',
		required: true,
		displayOptions: show('product', ['get']),
		default: '',
		placeholder: '2e97b37a-3118-4905-842c-19706bcf1455',
	},
	...returnAllAndLimit('product', 'getMany', 1000),
	{
		displayName: 'Options',
		name: 'productOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: show('product', ['get', 'getMany']),
		default: {},
		options: [
			{
				displayName: 'Include Pictures',
				name: 'includeImages',
				type: 'boolean',
				default: false,
				description:
					'Whether to add picture links. Shipper serves pictures for at most 30 new products a day; save the links instead of asking every time.',
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Product name or SKU (Get Many only)',
			},
		],
	},
];

export const geographyProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['geography'] } },
		options: [
			{
				name: 'List Countries',
				value: 'listCountries',
				action: 'List countries',
				description: 'Countries and their address levels',
			},
			{
				name: 'List Divisions',
				value: 'listDivisions',
				action: 'List divisions',
				description: 'Governorates, delegations or cities of a country',
			},
		],
		default: 'listDivisions',
	},
	{
		displayName: 'Country Code',
		name: 'countryCode',
		type: 'string',
		required: true,
		displayOptions: show('geography', ['listDivisions']),
		default: 'TN',
		description: 'Two-letter code: TN, DZ or MA',
	},
	{
		displayName: 'Options',
		name: 'divisionOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: show('geography', ['listDivisions']),
		default: {},
		options: [
			{
				displayName: 'Level',
				name: 'level',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: '1 for governorates, 2 for delegations',
			},
			{
				displayName: 'Parent ID',
				name: 'parentId',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: 'Only the divisions under this division (its ID from level 1)',
			},
		],
	},
];

export const reportProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['report'] } },
		options: [
			{
				name: 'Get Confirmation Stats',
				value: 'confirmationStats',
				action: 'Get confirmation stats',
				description:
					'Lead and delivery figures for orders confirmed by a Shipper confirmation service',
			},
			{
				name: 'Get Delivery Stats',
				value: 'deliveryStats',
				action: 'Get delivery stats',
				description: 'Shipment counts by status, failure reasons and delivery speed',
			},
			{
				name: 'Get In-House Confirmation Stats',
				value: 'internalConfirmationStats',
				action: 'Get in house confirmation stats',
				description: 'Same figures for orders you confirmed yourself',
			},
			{
				name: 'Get Overview',
				value: 'overview',
				action: 'Get overview',
				description: 'Revenue, expenses and profit of shipments by status',
			},
			{
				name: 'Get Product Performance',
				value: 'productPerformance',
				action: 'Get product performance',
				description: 'Per-product shipment, delivery and confirmation figures',
			},
		],
		default: 'overview',
	},
	...returnAllAndLimit('report', 'productPerformance', 1000),
	{
		displayName: 'Sort By',
		name: 'sortBy',
		type: 'options',
		options: [
			{ name: 'Absolute Confirmation Rate', value: 'absolute_confirmation_rate' },
			{ name: 'Confirmed Return Orders', value: 'confirmed_return_orders' },
			{ name: 'Conversion Rate', value: 'conversion_rate' },
			{ name: 'Delivered Orders', value: 'delivered_orders' },
			{ name: 'Failed Orders', value: 'failed_orders' },
			{ name: 'In Transit Orders', value: 'in_transit_orders' },
			{ name: 'Leads Confirmed', value: 'leads_confirmed' },
			{ name: 'Leads Total', value: 'leads_total' },
			{ name: 'Overall Confirmation Rate', value: 'overall_confirmation_rate' },
			{ name: 'Returning Orders', value: 'returning_orders' },
			{ name: 'Shipped Orders', value: 'shipped_orders' },
		],
		default: 'shipped_orders',
		required: true,
		displayOptions: { show: { resource: ['report'], operation: ['productPerformance'] } },
		description: 'Which figure to sort the products by',
	},
	{
		displayName: 'Filters',
		name: 'reportFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		displayOptions: { show: { resource: ['report'] } },
		default: {},
		options: [
			...dateFields('figures'),
			{
				displayName: 'Retailer Product ID',
				name: 'retailerProductId',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: 'Only the figures of this product (its numeric retailer product ID)',
			},
		],
	},
];
