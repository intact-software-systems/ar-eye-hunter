import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import type { JsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { lobbyCommitmentKey } from '../../lobby/group-lobby-storage.ts';
import { GroupStateRepositoryInvariantCorruptionError } from '../../persistence/group-state-persistence-contracts.ts';
import type { SessionWaiter } from '../reservations/group-session-waitlist.ts';

export interface StandbyCommitment {
    readonly queue: GroupRef | null;
    readonly seat: GroupRef | null;
}

interface ChangeStandbyCommitmentInput {
    readonly previous: StandbyCommitment;
    readonly target: GroupRef;
    readonly place: 'queue' | 'seat' | null;
    readonly reviewed: Pick<GroupSessionChange, 'previousStandbyRoom' | 'previousSeatRoom'>;
}

/** The player's review applies only to the specific previous room shown in the invitation. */
export function changeStandbyCommitment(
    { previous, target, place, reviewed }: ChangeStandbyCommitmentInput
): StandbyCommitment | null {
    const { queue, seat } = previous;
    if (place === null) {
        return {
            queue: queue && !isSameGroupRef(queue, target) ? queue : null,
            seat: seat && !isSameGroupRef(seat, target) ? seat : null
        };
    }
    const prior = previous[place];
    const expected = place === 'queue' ? reviewed.previousStandbyRoom : reviewed.previousSeatRoom;
    const replaces = prior && !isSameGroupRef(prior, target) ? prior : null;
    if (replaces ? !expected || !isSameGroupRef(expected, replaces) : expected !== undefined) {
        return null;
    }
    if (place === 'queue') {
        return { queue: target, seat };
    }
    return { queue: queue && !isSameGroupRef(queue, target) ? queue : null, seat: target };
}

export const STANDBY_COMMITMENTS_NAMESPACE = 'group-state:scheduled-standby-commitments';

export function standbyPlace(row: SessionWaiter | undefined): 'queue' | 'seat' | null {
    if (row?.state === 'standby-accepted') {
        return 'seat';
    }
    if (row?.state === 'standby-waiting' || row?.state === 'standby-offered') {
        return 'queue';
    }
    return null;
}

export function hasLiveStandbyPlace(row: SessionWaiter | undefined, now: number): boolean {
    return !!row && standbyPlace(row) !== null && (row.eligibleUntilEpochMs ?? Infinity) > now &&
        (!('expiresAtEpochMs' in row) || row.expiresAtEpochMs > now);
}

export interface StoredStandbyCommitment extends StandbyCommitment {
    readonly principalId: string;
}

export function decodeStandbyCommitment(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    scope: GroupScope
): RuntimeStateEntryValue<StoredStandbyCommitment> {
    const row = requireRecord(stored.value, 'Standby commitment');
    requireExactKeys(row, ['queue', 'seat', 'principalId'], 'Standby commitment');
    requireString(row.principalId, 'Standby player');
    const queue = row.queue === null ? null : decodeExactGroupRef(row.queue, 'Standby queue');
    const seat = row.seat === null ? null : decodeExactGroupRef(row.seat, 'Standby seat');
    if (
        (!queue && !seat) || (queue && !isSameGroupScope(queue, scope)) || (seat && !isSameGroupScope(seat, scope)) ||
        stored.entry.key !== lobbyCommitmentKey(scope, row.principalId)
    ) {
        throw new GroupStateRepositoryInvariantCorruptionError(
            stored.entry.key,
            'Standby commitment differs from its scope or player'
        );
    }
    return { entry: stored.entry, value: { queue, seat, principalId: row.principalId } };
}

export interface StandbySlot {
    readonly principalId: string;
    readonly stored: RuntimeStateEntryValue<StoredStandbyCommitment> | null;
}
