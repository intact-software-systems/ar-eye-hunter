import { validateIceServers, type ApiConfigResponse, type IceConfig } from '@shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { readApiBaseUrl } from '../api-client-config.ts';
import { sendApiHttpRequest, type ApiRequestOptions } from '../api/send-api-http-request.ts';
import { decodeApiConfigResponse } from './decode-api-config-response.ts';

export async function readApiConfig(
    options?: ApiRequestOptions,
    apiBaseUrl = readApiBaseUrl()
): Promise<ApiConfigResponse> {
    const apiUrl = URL.parse(`${apiBaseUrl}/api/config`, globalThis.document?.baseURI ?? globalThis.location?.href);
    if (
        apiUrl === null || (apiUrl.protocol !== 'http:' && apiUrl.protocol !== 'https:') ||
        apiUrl.username || apiUrl.password
    ) {
        throw new Error('The configured Rallar API base URL is invalid.');
    }
    const decoded = decodeApiConfigResponse(
        await sendApiHttpRequest<void, ApiJsonValue>({
            baseUrl: apiBaseUrl,
            path: '/api/config',
            method: 'GET',
            body: undefined,
            options
        }),
        apiUrl
    );
    if (decoded.left !== undefined) {
        throw new Error(decoded.left);
    }
    return decoded.right!;
}

export async function readIceCandidates(
    options?: ApiRequestOptions,
    apiBaseUrl = readApiBaseUrl()
): Promise<IceConfig> {
    const response = await sendApiHttpRequest<void, ApiJsonValue>({
        baseUrl: apiBaseUrl,
        path: '/api/webrtc/ice',
        method: 'GET',
        body: undefined,
        options
    });
    const issues = validateIceConfigResponse(response);
    if (issues.length > 0) {
        throw new Error(issues.join('; '));
    }
    return response as ApiJsonObject & IceConfig;
}

function validateIceConfigResponse(response: ApiJsonValue): readonly string[] {
    if (!isApiJsonObject(response)) {
        return ['ICE configuration must be an object.'];
    }
    const hasFiniteExpiry = typeof response.expiresAtEpochMs === 'number' && Number.isFinite(response.expiresAtEpochMs);
    return [
        ...(hasFiniteExpiry ? [] : ['ICE configuration must have a finite expiry.']),
        ...validateIceServers(response.iceServers)
    ];
}
