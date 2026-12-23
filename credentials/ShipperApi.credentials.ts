import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';
import { BASE_URL } from '../nodes/Shipper/GenericFunctions';

export class ShipperApi implements ICredentialType {
	name = 'shipperApi';

	displayName = 'Shipper API';

	icon: Icon = { light: 'file:../nodes/Shipper/shipper.svg', dark: 'file:../nodes/Shipper/shipper.dark.svg' };

	documentationUrl = 'https://github.com/NassimBenNsib/n8n-nodes-shipper?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'Generate it in your Shipper dashboard under Integrations → API',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey.trim()}}',
				Accept: 'application/json',
			},
		},
	};

	// Lists the supported countries. Shipper answers a wrong key with HTTP 401
	// {"message":"Unauthenticated."}, which fails the test.
	test: ICredentialTestRequest = {
		request: {
			baseURL: BASE_URL,
			url: '/countries',
			method: 'GET',
		},
	};
}
