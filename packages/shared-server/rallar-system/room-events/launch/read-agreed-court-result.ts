import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import { decodeRoomMatchReport } from '@shared/api/room-move-lists/room-match-report.ts';

import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { RoomMoveListRepository } from '../../room-move-lists/room-move-list-repository.ts';
import type { CourtResult } from './court-result.ts';

/**
 * Reads the match's own list, which is final once its seats agree. The receipt checks that each ranked player belongs to
 * the court, and how many there are. The digest leaves out who reported, because seats may still join an agreed result.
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
    const { reports: [{ value }], ...list } = record;
    const { standings } = decodeRoomMatchReport(value);
    const players = new Set(list.seats.map(({ principalId }) => principalId));
    if (standings.length !== players.size || standings.some(({ principalId }) => !players.has(principalId))) {
        throw new TypeError('The result does not rank exactly every player of the list.');
    }
    return {
        trust: result.trust,
        digest: computeSha256CanonicalJson({ ...list, value }),
        standings: [...standings].sort((left, right) => left.rank - right.rank)
    };
}
