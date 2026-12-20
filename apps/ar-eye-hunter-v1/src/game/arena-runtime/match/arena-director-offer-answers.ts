import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaHandOverAnswer } from '../../arena-contracts.ts';

/**
 * The answers to the director's open offer (`director-hand-over-offer`): the arena each answering player session
 * holds, by session. An answer to another offer, or to none, is not one; a session's later answer replaces its earlier
 * one, so an offer made again counts each session once.
 */
export class ArenaDirectorOfferAnswers {
    private offerId: string | undefined = undefined;
    private answers = new Map<string, ArenaSnapshot | null>();

    open(offerId: string): void {
        this.offerId = offerId;
        this.answers = new Map();
    }

    close(offerId: string): void {
        if (this.offerId === offerId) {
            this.offerId = undefined;
            this.answers = new Map();
        }
    }

    record(answer: ArenaHandOverAnswer): void {
        if (this.offerId !== undefined && answer.offerId === this.offerId) {
            this.answers.set(answer.sessionId, answer.snapshot);
        }
    }

    /** The answers to the given offer while it is the open one; none to any other. */
    getAnswers(offerId: string): ReadonlyMap<string, ArenaSnapshot | null> {
        return this.offerId === offerId ? this.answers : new Map();
    }
}
