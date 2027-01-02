import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import { decodeRoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';

import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { RoomMoveListRepository } from '../../room-move-lists/room-move-list-repository.ts';
import type { CourtResult } from './court-result.ts';

/**
 * Reads the match's own list, which is final once every one of its seats reported the same. The receipt checks that
 * each ranked player belongs to the court, and how many there are.
 */
export async function readAgreedCourtResult(
    moveLists: Pick<RoomMoveListRepository, 'findList'>,
    { destination }: CourtLaunch,
    { protocol }: CourtDestinationPolicy
): Promise<CourtResult> {
    const record = (await moveLists.findList(destination.room))?.value;
    if (record?.listId !== destination.matchId || record.rulesId !== protocol) {
        throw new TypeError('Court match unavailable.');
    }
    const result = computeRoomMoveListResult(record);
    if (result?.status !== 'agreed') {
        throw new TypeError('The players have not agreed on a result.');
    }
    const { standings } = decodeRoomMatchReport(result.reports[0].value);
    const players = new Set(record.seats.map(({ principalId }) => principalId));
    if (standings.length !== players.size || standings.some(({ principalId }) => !players.has(principalId))) {
        throw new TypeError('The result does not rank exactly every player of the list.');
    }
    return {
        trust: result.trust,
        digest: computeSha256CanonicalJson(record),
        standings: [...standings].sort((left, right) => left.rank - right.rank)
    };
}
