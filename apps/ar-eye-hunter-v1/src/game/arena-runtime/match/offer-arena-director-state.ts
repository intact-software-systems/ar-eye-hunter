import { rallar } from '@shared-web/browser/rallar.ts';
import { readRallarGameRoomParticipants } from '@shared-web/game/match/rallar-game-participation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';

import { GAME_PROTOCOL, type ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaDirectorOfferAnswers } from './arena-director-offer-answers.ts';

export interface ArenaDirectorOffer {
    readonly match: ArenaRallarGameMatchHandle;
    readonly answers: ArenaDirectorOfferAnswers;
    readonly timers: Timers;
    /** On the timers' clock: the offer ends then with the answers it has. */
    readonly deadlineAtMs: number;
    /** Whether the answers so far end the offer before its deadline. */
    readonly isSettled: (answers: ReadonlyMap<string, ArenaSnapshot | null>) => boolean;
}

const OFFER_READ_INTERVAL_MS = 250;
/** The director offers again every fourth read, each second, until the offer settles: an offer or answer may be lost. */
const OFFER_REPEAT_READS = 4;

/**
 * The director asks the room's player pages for the arena each holds (D1116 Q9) and answers what they answered once the
 * answers settle the offer or its deadline passes. A player answers each offer it hears, and the answers count a
 * session once (`ArenaDirectorOfferAnswers`), so the offer made again changes nothing a player already answered.
 */
export async function offerArenaDirectorState(
    offer: ArenaDirectorOffer
): Promise<ReadonlyMap<string, ArenaSnapshot | null>> {
    const offerId = crypto.randomUUID();
    offer.answers.open(offerId);
    let reads = 0;
    try {
        await readUntil({
            timers: offer.timers,
            intervalMs: OFFER_READ_INTERVAL_MS,
            deadlineAtMs: offer.deadlineAtMs,
            read: async () => {
                if (reads % OFFER_REPEAT_READS === 0) {
                    // The answers are what the reads look for; the send's delivery is not awaited.
                    void offer.match.publishEvent({
                        protocol: GAME_PROTOCOL,
                        kind: 'director-hand-over-offer',
                        offerId
                    })
                        .catch(() => {});
                }
                reads += 1;
                return offer.answers.getAnswers(offerId);
            },
            accept: offer.isSettled
        });
        return offer.answers.getAnswers(offerId);
    }
    finally {
        offer.answers.close(offerId);
    }
}

/**
 * The room's player sessions in its presence other than the director's own; undefined while the page holds no server
 * time to tell which are present, so a director does not take itself to be alone.
 */
export function readArenaOtherPlayers(
    room: GroupSnapshot | undefined,
    directorSessionId: string
): readonly string[] | undefined {
    return readRallarGameRoomParticipants(room, rallar)
        ?.map((participant) => participant.sessionId)
        .filter((sessionId) => sessionId !== directorSessionId);
}
