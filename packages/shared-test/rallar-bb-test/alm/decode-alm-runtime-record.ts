import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { RallarBlackBoxTestRecord } from '../rallar-black-box-test-contracts.ts';

export function decodeAlmRuntimeRecord(value: unknown): RallarBlackBoxTestRecord {
    return typeof value === 'object' && value !== null
        ? value as RallarBlackBoxTestRecord
        : {};
}

/** Keyed by every verdict kind, so a new kind fails to compile here instead of decoding as an invalid result. */
const ALM_ADMISSION_VERDICT_KINDS: Readonly<Record<ALDeliveryAdmissionVerdict['kind'], true>> = {
    admitted: true,
    duplicate: true,
    pending: true,
    deferred: true,
    refused: true,
    unroutable: true,
    superseded: true,
    expired: true,
    skipped: true,
    'storage-unavailable': true,
    failed: true
};

export const ALM_ADMISSION_VERDICTS: readonly string[] = Object.freeze(Object.keys(ALM_ADMISSION_VERDICT_KINDS));
