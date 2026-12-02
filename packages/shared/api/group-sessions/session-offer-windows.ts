import { requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';

export interface SessionOfferWindows {
    readonly farMs: number;
    readonly nearMs: number;
}

export const DEFAULT_SESSION_OFFER_WINDOWS: SessionOfferWindows = { farMs: 43_200_000, nearMs: 600_000 };

export function decodeSessionOfferWindows(value: unknown): SessionOfferWindows {
    const windows = requireRecord(value, 'Scheduled seat offer windows');
    requireExactKeys(windows, ['farMs', 'nearMs'], 'Scheduled seat offer windows');
    requirePositiveInteger(windows.farMs, 'Advance offer duration');
    requirePositiveInteger(windows.nearMs, 'Near-start offer duration');
    return { farMs: Number(windows.farMs), nearMs: Number(windows.nearMs) };
}
