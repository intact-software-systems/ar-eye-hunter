import {
    requireEpoch,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import type { CourtDestinationPolicy, RoomSaveResult } from '@shared/api/room-guests/court-destination-policy.ts';
import type { RoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';
import { createRallarMatchResultIdempotencyKey } from '@shared/rallar-match/results.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RoomOwnedAppData } from '../../../app-data/room-owned-app-data.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { CourtResult } from './court-result.ts';

/** Reads the single final match from the save that the game's server owns. */
export async function readSavedCourtResult(
    data: Pick<RoomOwnedAppData, 'read'>,
    { destination, grants }: CourtLaunch,
    { protocol, result: source }: CourtDestinationPolicy & { readonly result: RoomSaveResult; }
): Promise<CourtResult> {
    const { room } = destination;
    const save = (await data.read(room)).find(({ key }) =>
        key.namespace === source.namespace && key.storeName === source.storeName && key.key === room.groupId
    )?.entry;
    if (save?.schemaVersion !== 1) {
        throw new TypeError('Missing court save.');
    }
    const result = decodeNativeResult(save.value, destination);
    assertBoundResult(result, destination, { protocol, authority: source.authority });
    return {
        trust: 'server-validated',
        digest: computeSha256CanonicalJson(result),
        standings: decodeNativeStandings(result.standings, grants)
    };
}

function assertBoundResult(
    result: ReturnType<typeof requireRecord>,
    { room, matchId }: CourtLaunch['destination'],
    { protocol, authority: id }: { readonly protocol: string; readonly authority: string; }
): void {
    const authority = { kind: 'server' as const, id, epoch: 1 };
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
}

function decodeNativeStandings(standings: unknown, grants: CourtLaunch['grants']): readonly RoomMatchReport.Standing[] {
    if (!Array.isArray(standings)) {
        throw new TypeError('Missing match standings.');
    }
    const ranks = new Set<number>();
    return standings.map((raw) => {
        const row = requireRecord(raw, 'Match standing');
        requireString(row.participantId, 'Match seat');
        requirePositiveInteger(row.rank, 'Match rank');
        const seat = grants.find((grant) => grant.sessionId === row.participantId);
        if (!seat || row.principalId !== seat.clientId || !jsonEquals(row.sessionIds, [seat.sessionId])) {
            throw new TypeError('Standing outside this court.');
        }
        ranks.add(row.rank);
        if (row.tieGroup !== ranks.size) {
            throw new TypeError('Invalid native tie group.');
        }
        return { principalId: seat.clientId, rank: row.rank };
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
