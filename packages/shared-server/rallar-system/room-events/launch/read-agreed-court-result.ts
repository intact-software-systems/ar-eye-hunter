import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import { decodeRoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';

import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { RoomMoveListRepository } from '../../room-move-lists/room-move-list-repository.ts';
import type { CourtResult } from './court-result.ts';

/** Reads the match's own list, which is final once every seat of the court reported the same. */
export async function readAgreedCourtResult(
    moveLists: Pick<RoomMoveListRepository, 'findList'>,
    { destination, grants }: CourtLaunch,
    { protocol }: CourtDestinationPolicy
): Promise<CourtResult> {
    const record = (await moveLists.findList(destination.room))?.value;
    if (record?.listId !== destination.matchId || record.rulesId !== protocol) {
        throw new TypeError('Court match unavailable.');
    }
    const players = new Set(grants.map(({ clientId }) => clientId));
    if (record.seats.length !== players.size || record.seats.some(({ principalId }) => !players.has(principalId))) {
        throw new TypeError('The list has other players than this court.');
    }
    const result = computeRoomMoveListResult(record);
    if (result?.status !== 'agreed') {
        throw new TypeError('The players have not agreed on a result.');
    }
    const { standings } = decodeRoomMatchReport(result.reports[0].value);
    if (standings.length !== players.size) {
        throw new TypeError('The result does not rank every player of this court.');
    }
    return {
        trust: result.trust,
        digest: computeSha256CanonicalJson(record),
        standings: [...standings].sort((left, right) => left.rank - right.rank)
    };
}
