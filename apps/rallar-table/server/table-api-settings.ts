import { isApiJsonObject, type ApiJsonObject } from '../../../packages/shared/api/api-json-value.ts';

/** HTTP and WebSocket traffic both use the Table origin when proxying a shared API. */
export function decodeTableApiSettings(settings: unknown, url: URL): ApiJsonObject | undefined {
    if (!isApiJsonObject(settings)) {
        return;
    }
    const wsBaseUrl = (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host;
    return { ...settings, apiBaseUrl: url.origin, wsBaseUrl };
}
