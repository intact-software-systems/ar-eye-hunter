import {
    toNetworkPlacement,
    type NetworkPlacement
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-network-placement.ts';

export const NETWORK_TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';

export async function readNetworkPlacement(): Promise<NetworkPlacement> {
    try {
        const response = await fetch(NETWORK_TRACE_URL, { signal: AbortSignal.timeout(3000), redirect: 'error' });
        if (response.ok) {
            return toNetworkPlacement(await response.text());
        }
    }
    catch {
        // Placement probes must never prevent cleanup or determine RTC success.
    }
    return toNetworkPlacement('');
}
