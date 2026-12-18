import type { JsonValue } from '../../../../json-compare/compare-json-values.ts';

import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';

export interface NetworkPlacement {
    readonly country: string;
    readonly edge: string;
}

// Serialized into the remote browser script too. Discard IP and all other trace fields at the source.
export function toNetworkPlacement(trace: string): NetworkPlacement {
    const country = /^loc=([A-Z]{2})$/m.exec(trace)?.[1] ?? 'unknown';
    const edge = /^colo=([A-Z]{3})$/m.exec(trace)?.[1] ?? 'unknown';
    return { country, edge };
}

export function decodeNetworkPlacement(value: JsonValue | undefined): NetworkPlacement | undefined {
    if (!isJsonObject(value)) {
        return undefined;
    }
    const { country, edge } = value;
    if (
        typeof country !== 'string' || !/^(?:[A-Z]{2}|unknown)$/.test(country) ||
        typeof edge !== 'string' || !/^(?:[A-Z]{3}|unknown)$/.test(edge)
    ) {
        return undefined;
    }
    return { country, edge };
}
