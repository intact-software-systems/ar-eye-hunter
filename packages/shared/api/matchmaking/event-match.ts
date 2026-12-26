import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireNullableEpoch,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { GroupRef } from '../group-types.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { decodeSearchId } from './matchmaking-request.ts';

export interface EventMatchFormat {
    readonly activity: string;
    readonly capacity: number;
    readonly courtCapacities: readonly number[];
}

export type EventMatchRequest =
    | Readonly<{ action: 'start-event'; searchId: string; rosterRevision: string; activity: string; }>
    | Readonly<{ action: 'cancel'; searchId: string; }>;

export interface EventMatchSnapshot {
    readonly source: GroupRef;
    readonly rosterRevision: string;
    readonly size: number;
    readonly status: 'idle' | 'searching' | 'proposed';
    readonly searchId: string | null;
    readonly activity: string | null;
    readonly opponentSize: number | null;
    readonly host: boolean;
    readonly observedAtEpochMs: number;
    readonly expiresAtEpochMs: number | null;
}

export function decodeEventMatchFormat(value: unknown): EventMatchFormat {
    const format = requireRecord(value, 'Event match format');
    requireExactKeys(format, ['activity', 'capacity', 'courtCapacities'], 'Event match format');
    const { capacity, courtCapacities } = format;
    requirePositiveInteger(capacity, 'Event capacity');
    if (
        capacity < 2 || !Array.isArray(courtCapacities) || courtCapacities.length > 32 ||
        !courtCapacities.includes(2) || Array.from(courtCapacities).some((seats) => seats !== 1 && seats !== 2)
    ) {
        throw new TypeError('Opposing play needs a two-seat court and supports only single and two-seat courts');
    }
    return { activity: assertValidRallarRouteId(format.activity), capacity, courtCapacities };
}

export function sameEventMatchFormat(left: EventMatchFormat, right: EventMatchFormat): boolean {
    return left.activity === right.activity && left.capacity === right.capacity &&
        left.courtCapacities.length === right.courtCapacities.length &&
        left.courtCapacities.every((capacity, index) => capacity === right.courtCapacities[index]);
}

export function decodeGatheringRevision(value: unknown): string {
    requireString(value, 'Gathering term');
    if (!/^[a-f0-9]{64}$/.test(value)) {
        throw new TypeError('Invalid gathering term');
    }
    return value;
}

export function decodeEventMatchRequest(value: unknown): EventMatchRequest {
    const request = requireRecord(value, 'Event match request');
    const searchId = decodeSearchId(request.searchId);
    const action = requireOneOf(request.action, ['start-event', 'cancel'], 'Event match action');
    if (action === 'cancel') {
        requireExactKeys(request, ['action', 'searchId'], 'Cancel event match');
        return { action, searchId };
    }
    requireExactKeys(request, ['action', 'searchId', 'activity', 'rosterRevision'], 'Find another gathering');
    return {
        action,
        searchId,
        activity: assertValidRallarRouteId(request.activity),
        rosterRevision: decodeGatheringRevision(request.rosterRevision)
    };
}

export function decodeEventMatchSnapshot(value: unknown): EventMatchSnapshot {
    const view = requireRecord(value, 'Event match');
    requireExactKeys(view, [
        'source',
        'rosterRevision',
        'size',
        'status',
        'searchId',
        'activity',
        'opponentSize',
        'host',
        'observedAtEpochMs',
        'expiresAtEpochMs'
    ], 'Event match');
    const { size, host, observedAtEpochMs, expiresAtEpochMs, opponentSize } = view;
    const status = requireOneOf(view.status, ['idle', 'searching', 'proposed'], 'Event match status');
    requirePositiveInteger(size, 'Party size');
    requireEpoch(observedAtEpochMs, 'Observation time');
    requireNullableEpoch(expiresAtEpochMs, 'Search deadline');
    if (opponentSize !== null) {
        requirePositiveInteger(opponentSize, 'Opponent size');
    }
    const idle = status === 'idle';
    if (
        typeof host !== 'boolean' || (host && status !== 'proposed') ||
        (status === 'proposed') !== (opponentSize !== null) || idle !== (view.searchId === null) ||
        idle !== (view.activity === null) || idle !== (expiresAtEpochMs === null) ||
        (expiresAtEpochMs !== null && expiresAtEpochMs <= observedAtEpochMs)
    ) {
        throw new TypeError('Inconsistent event match');
    }
    return {
        source: decodeExactGroupRef(view.source, 'Gathering'),
        rosterRevision: decodeGatheringRevision(view.rosterRevision),
        status,
        size,
        host,
        observedAtEpochMs,
        expiresAtEpochMs,
        opponentSize,
        searchId: idle ? null : decodeSearchId(view.searchId),
        activity: idle ? null : assertValidRallarRouteId(view.activity)
    };
}
