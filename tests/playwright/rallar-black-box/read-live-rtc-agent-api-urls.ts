import type { AgentPrefix } from './live-rtc-delivery-operations.ts';

/** Whether the run has three API processes, read as the Playwright configuration that starts them reads it. */
export function isLiveRtcClusterEnabled(): boolean {
    return process.env.RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER === '1';
}

/** The API process each agent's page uses: one of its own on a cluster, the run's one otherwise. */
export function readLiveRtcAgentApiUrls(baseApiUrl: string | undefined): Readonly<Record<AgentPrefix, string>> {
    if (!baseApiUrl) {
        throw new Error('Live RTC browser agents require an API base URL.');
    }
    if (!isLiveRtcClusterEnabled()) {
        return { A: baseApiUrl, B: baseApiUrl, C: baseApiUrl };
    }
    const B = process.env.VITE_RALLAR_API_BASE_URL_B?.trim();
    const C = process.env.VITE_RALLAR_API_BASE_URL_C?.trim();
    if (!B || !C) {
        throw new Error('RTC cluster proof requires API origins for A, B, and C.');
    }
    const urls = { A: baseApiUrl, B, C };
    const origins = Object.values(urls).map((url) => new URL(url).origin);
    if (new Set(origins).size !== 3) {
        throw new Error('RTC cluster proof requires three distinct API origins.');
    }
    return urls;
}
