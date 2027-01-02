import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import { decodeCourtReceipt, type CourtReceipt } from '@shared/api/room-events/court-receipt.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';

import type { RoomMoveListRepository } from '../../room-move-lists/room-move-list-repository.ts';
import type { CourtResult } from './court-result.ts';
import { readAgreedCourtResult } from './read-agreed-court-result.ts';

export interface CourtResultSources {
    readonly moveLists: Pick<RoomMoveListRepository, 'findList'>;
}

/** Collects the match that its players agreed on. Only the event roster receives points. */
export async function collectReceipt(
    { moveLists }: CourtResultSources,
    launch: CourtLaunch,
    policy: CourtDestinationPolicy
): Promise<CourtReceipt> {
    const { destination, grants } = launch;
    if (destination.activity !== policy.activity || !isSameGroupScope(destination.room, policy.destination)) {
        throw new TypeError('Wrong court deployment.');
    }
    const { digest, standings } = await readAgreedCourtResult(moveLists, launch, policy);
    return decodeCourtReceipt({
        destination,
        digest,
        awards: computeAwards(standings, grants, policy)
    });
}

/** A player who claimed a seat but is not in the standings gets no award. */
function computeAwards(
    standings: CourtResult['standings'],
    grants: CourtLaunch['grants'],
    { capacity, minimumPlayers = capacity }: CourtDestinationPolicy
): CourtReceipt['awards'] {
    const seats = new Map(grants.map((grant) => [grant.clientId, grant]));
    if (standings.length < minimumPlayers || standings.length > capacity) {
        throw new TypeError('Incomplete court roster.');
    }
    return standings.map(({ principalId, rank }, index) => {
        const seat = seats.get(principalId);
        if (!seat) {
            throw new TypeError('Standing outside this court.');
        }
        seats.delete(principalId);
        if (rank !== index + 1 && rank !== standings[index - 1]?.rank) {
            throw new TypeError('Invalid match rank.');
        }
        return { principalId: seat.principalId, points: standings.length - rank };
    });
}
