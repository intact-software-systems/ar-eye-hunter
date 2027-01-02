import { normalizeApiBaseUrl, readApiBaseUrl } from '../../api-client-config.ts';

let nearbyApiBaseUrl = '';

/**
 * A page that a Worker serves passes the API's own address here, because a relayed request has no network.
 * An empty address sends nearby requests where all others go.
 */
export function configureNearbyApi(baseUrl: string): void {
    nearbyApiBaseUrl = normalizeApiBaseUrl(baseUrl);
}

/** Where nearby requests go. Stored credentials stay keyed by `readApiBaseUrl()`, as in the rest of the page. */
export function readNearbyApiBaseUrl(): string {
    return nearbyApiBaseUrl || readApiBaseUrl();
}
