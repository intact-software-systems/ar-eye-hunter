import type { ArenaHandOverOffer, GameRealtimeMessage } from '../../arena-contracts.ts';

type ArenaHandOverHolding = Extract<GameRealtimeMessage, Readonly<{ kind: 'player-hand-over-holding'; }>>;

/**
 * The player sessions that answered the director's open hand-over offer holding its match at the offered revision or
 * a newer one, in the order they answered. An answer to another offer, or to none, is not one.
 */
export class ArenaDirectorHandOverHolders {
    private offer: ArenaHandOverOffer | undefined = undefined;
    private sessionIds: string[] = [];

    open(offer: ArenaHandOverOffer): void {
        this.offer = offer;
        this.sessionIds = [];
    }

    close(offerId: string): void {
        if (this.offer?.offerId === offerId) {
            this.offer = undefined;
            this.sessionIds = [];
        }
    }

    record(holding: ArenaHandOverHolding): void {
        const offer = this.offer;
        if (
            offer === undefined || holding.offerId !== offer.offerId || holding.matchId !== offer.matchId ||
            holding.revision < offer.revision || this.sessionIds.includes(holding.sessionId)
        ) {
            return;
        }
        this.sessionIds.push(holding.sessionId);
    }

    getSessionIds(): readonly string[] {
        return this.sessionIds;
    }
}
