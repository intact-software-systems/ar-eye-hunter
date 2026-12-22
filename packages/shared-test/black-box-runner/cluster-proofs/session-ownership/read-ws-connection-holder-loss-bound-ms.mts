import { computeWsConnectionHolderLossBoundMs } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const API_V1_DEFAULTS_URL = new URL(
    '../../../../../apps/api-v1/resources/configuration/defaults-config.json',
    import.meta.url
);

/** The one default this proof reads, as the file may or may not carry it. */
interface ApiV1LeaseDefaults {
    readonly topology?: { readonly delivery?: { readonly leaseDurationMs?: number; }; };
}

/**
 * How long after a process stops renewing its lease the others have provably counted it lost, from the lease the
 * managed API processes run under: the API's configured default, which no proof overrides.
 */
export async function readWsConnectionHolderLossBoundMs(): Promise<number> {
    const defaults: ApiV1LeaseDefaults = JSON.parse(await readFile(API_V1_DEFAULTS_URL, 'utf8'));
    const leaseDurationMs = defaults.topology?.delivery?.leaseDurationMs;
    assert.ok(typeof leaseDurationMs === 'number', 'The API defaults name topology.delivery.leaseDurationMs');
    return computeWsConnectionHolderLossBoundMs(leaseDurationMs);
}
