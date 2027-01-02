import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { CourtLaunch } from '@shared/api/room-events/court-destination.ts';
import { decodeCourtReceipt, type CourtReceipt } from '@shared/api/room-events/court-receipt.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';

import type { RoomOwnedAppData } from '../../../app-data/room-owned-app-data.ts';
import type { RoomMoveListRepository } from '../../room-move-lists/room-move-list-repository.ts';
import type { CourtResult } from './court-result.ts';
import { readAgreedCourtResult } from './read-agreed-court-result.ts';
import { readSavedCourtResult } from './read-saved-court-result.ts';

export interface CourtResultSources {
    readonly data: Pick<RoomOwnedAppData, 'read'>;
    readonly moveLists: Pick<RoomMoveListRepository, 'findList'>;
}

/** Collects the match from the source its deployment names. Only the event roster receives points. */
export async function collectReceipt(
    { data, moveLists }: CourtResultSources,
    launch: CourtLaunch,
    policy: CourtDestinationPolicy
): Promise<CourtReceipt> {
    const { destination, grants } = launch;
    const { result: source } = policy;
    if (destination.activity !== policy.activity || !isSameGroupScope(destination.room, policy.destination)) {
        throw new TypeError('Wrong court deployment.');
    }
    const { trust, digest, standings } = source.from === 'room-save'
        ? await readSavedCourtResult(data, launch, { ...policy, result: source })
        : await readAgreedCourtResult(moveLists, launch, policy);
    return decodeCourtReceipt({
        destination,
        trust,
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
