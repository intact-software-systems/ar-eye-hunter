import type { ApiJsonValue } from '../api-json-value.ts';

/** A payload limit the advertised policy can state: a finite number of bytes at or above 0, which has a JSON form. */
export function isRallarServerWsPayloadLimit(value: ApiJsonValue | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
