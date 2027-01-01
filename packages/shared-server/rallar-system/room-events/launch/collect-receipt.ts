import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import { decodeCourtReceipt, type CourtReceipt } from '@shared/api/room-events/court-receipt.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { createRallarMatchResultIdempotencyKey } from '@shared/rallar-match/results.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RoomOwnedAppData } from '../../../app-data/room-owned-app-data.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';

/** A player who claimed a seat but is not in the native standings gets no award. */
function decodeAwards(
    standings: unknown,
    { grants }: CourtLaunch,
    { capacity, minimumPlayers = capacity }: CourtDestinationPolicy
): CourtReceipt['awards'] {
    const arrived = grants.filter((grant) => grant.sessionId !== null);
    const seats = new Map(arrived.map((grant) => [grant.sessionId, grant]));
    if (
        !Array.isArray(standings) || standings.length < minimumPlayers || standings.length > capacity ||
        seats.size !== arrived.length
    ) {
        throw new TypeError('Incomplete court roster.');
    }
    let rank = 0;
    let tieGroup = 0;
    return standings.map((raw, index) => {
        const row = requireRecord(raw, 'Match standing');
        requireString(row.participantId, 'Match seat');
        const seat = seats.get(row.participantId);
        if (!seat || row.principalId !== seat.clientId || !jsonEquals(row.sessionIds, [seat.sessionId])) {
            throw new TypeError('Standing outside this court.');
        }
        seats.delete(row.participantId);
        if (row.rank !== rank || index === 0) {
            rank = index + 1;
            tieGroup++;
        }
        if (row.rank !== rank || row.tieGroup !== tieGroup) {
            throw new TypeError('Invalid native match rank.');
        }
        return { principalId: seat.principalId, points: standings.length - rank };
    });
}

/** Read the single final match from its server-owned save. Only the event roster receives points. */
export async function collectReceipt(
    data: Pick<RoomOwnedAppData, 'read'>,
    launch: CourtLaunch,
    policy: CourtDestinationPolicy
): Promise<CourtReceipt> {
    const { destination } = launch;
    const { room, matchId, activity } = destination;
    const { protocol, namespace, storeName } = policy;
    if (activity !== policy.activity || !isSameGroupScope(room, policy.destination)) {
        throw new TypeError('Wrong court deployment.');
    }
    const save = (await data.read(room)).find(({ key }) =>
        key.namespace === namespace && key.storeName === storeName && key.key === room.groupId
    )?.entry;
    if (save?.schemaVersion !== 1) {
        throw new TypeError('Missing court save.');
    }
    const result = decodeNativeResult(save.value, destination);
    const authority = { kind: 'server' as const, id: policy.authority, epoch: 1 };
    const { startedAtEpochMs, finishedAtEpochMs } = result;
    requireEpoch(startedAtEpochMs, 'Match start');
    requirePositiveInteger(finishedAtEpochMs, 'Match finish');
    const idempotencyKey = createRallarMatchResultIdempotencyKey({
        roomRef: room,
        matchId,
        protocol,
        authority,
        finishedAtEpochMs
    });
    if (
        result.idempotencyKey !== idempotencyKey || result.protocol !== protocol || result.matchId !== matchId ||
        result.resultId !== matchId || !jsonEquals(result.roomRef, room) || result.trust !== 'server-validated' ||
        !jsonEquals(result.authority, authority) || startedAtEpochMs > finishedAtEpochMs
    ) {
        throw new TypeError('Unbound native result.');
    }
    return decodeCourtReceipt({
        destination,
        digest: computeSha256CanonicalJson(result),
        idempotencyKey,
        finishedAtEpochMs,
        awards: decodeAwards(result.standings, launch, policy)
    });
}

function decodeNativeResult(
    value: unknown,
    { room, matchId, occurrence }: CourtLaunch['destination']
): ReturnType<typeof requireRecord> {
    const state = requireRecord(value, 'Court save');
    if ('result' in state) {
        if (
            'results' in state || state.matchId !== matchId || state.courtOccurrence !== occurrence ||
            !jsonEquals(state.roomRef, room)
        ) {
            throw new TypeError('Court match unavailable.');
        }
        return requireRecord(state.result, 'Native match');
    }
    if (
        state.groupId !== room.groupId || state.id !== matchId || !Array.isArray(state.results) ||
        state.results.length !== 1
    ) {
        throw new TypeError('Court match unavailable.');
    }
    return requireRecord(state.results[0], 'Native match');
}
