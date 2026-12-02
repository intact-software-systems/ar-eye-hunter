import type { PlainJsonRecord } from '../../repository/compare-plain-json.ts';
import { requireEpoch, requireExactKeys, requireExactOptionalKeys, requireRecord } from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import type { EventRecoveryPriority } from './event-recovery-priority.ts';

export namespace EventOrganizerRecovery {
    export interface Policy {
        readonly replacementId: string | null;
        readonly deputyId: string | null;
        readonly graceMs: number;
        readonly tierWindowMs: number;
    }
    export interface Loss extends EventRecoveryPriority {
        readonly lossId: string;
        readonly eligibleDigest: string;
        readonly absentSince: number;
    }
}

export interface EventOrganizerRecovery extends EventOrganizerRecovery.Policy {
    readonly policyRevision: number;
    readonly loss: EventOrganizerRecovery.Loss | null;
}

function decodeRecoveryDuration(value: unknown): number {
    requireEpoch(value, 'Organizer recovery duration');
    if (value === 0 || value > Math.floor((Number.MAX_SAFE_INTEGER - 8_640_000_000_000_000) / 3)) {
        throw new TypeError('Organizer recovery duration exceeds supported time.');
    }
    return value;
}

export function decodeEventRecoveryPolicy(value: unknown): EventOrganizerRecovery.Policy {
    const row = requireRecord(value, 'Organizer recovery policy');
    requireExactOptionalKeys({ value: row, required: [], optional: ['replacementId', 'deputyId', 'graceMs', 'tierWindowMs'], label: 'Organizer recovery policy' });
    const replacementId = row.replacementId == null ? null : assertValidRallarRouteId(row.replacementId);
    const deputyId = row.deputyId == null ? null : assertValidRallarRouteId(row.deputyId);
    if (replacementId !== null && replacementId === deputyId) throw new TypeError('Organizer priority tiers must name different participants.');
    return { replacementId, deputyId, graceMs: decodeRecoveryDuration(row.graceMs === undefined ? 120_000 : row.graceMs),
        tierWindowMs: decodeRecoveryDuration(row.tierWindowMs === undefined ? 60_000 : row.tierWindowMs) };
}

export function decodeEventOrganizerRecovery(value: unknown): EventOrganizerRecovery {
    const row = requireRecord(value, 'Stored organizer recovery');
    requireExactKeys(row, ['replacementId', 'deputyId', 'graceMs', 'tierWindowMs', 'policyRevision', 'loss'], 'Stored organizer recovery');
    const { policyRevision, loss, ...policy } = row;
    requireEpoch(policyRevision, 'Organizer policy revision');
    if (!policyRevision) throw new TypeError('Invalid organizer policy revision.');
    const settings = decodeEventRecoveryPolicy(policy);
    if (loss === null) return { ...settings, policyRevision, loss };
    const observed = requireRecord(loss, 'Organizer loss');
    requireExactKeys(observed, ['lossId', 'absentSince', 'opened', 'nextTierAt', 'eligibleDigest'], 'Organizer loss');
    requireEpoch(observed.absentSince, 'Organizer absence');
    const { opened, nextTierAt } = observed;
    if (opened !== null && opened !== 'replacement' && opened !== 'deputy' && opened !== 'staff') throw new TypeError('Invalid organizer claim tier.');
    if (nextTierAt !== null) requireEpoch(nextTierAt, 'Organizer tier boundary');
    if ((opened === 'staff') !== (nextTierAt === null) || (nextTierAt !== null && nextTierAt < observed.absentSince)) throw new TypeError('Invalid organizer claim boundary.');
    return { ...settings, policyRevision, loss: { lossId: assertValidRallarRouteId(observed.lossId), eligibleDigest: assertValidRallarRouteId(observed.eligibleDigest), absentSince: observed.absentSince, opened, nextTierAt } };
}

export function decodeEventRecoveryFields(row: PlainJsonRecord) {
    if (row.organizerWakeAt !== undefined) {
        requireEpoch(row.organizerWakeAt, 'Organizer recovery wake');
        if (!row.organizerRecovery || row.organizerWakeAt > Number(row.closesAt)) throw new TypeError('Invalid organizer recovery wake.');
    }
    return { ...(row.organizerWakeAt !== undefined && { organizerWakeAt: row.organizerWakeAt }),
        ...(row.organizerRecovery !== undefined && { organizerRecovery: decodeEventOrganizerRecovery(row.organizerRecovery) }) };
}
