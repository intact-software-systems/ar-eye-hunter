import { describe, expect, it } from 'vitest';

import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import type { ArenaHandOverAnswer } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { ArenaDirectorOfferAnswers } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-offer-answers.ts';

function answer(sessionId: string, offerId: string, revision: number | undefined): ArenaHandOverAnswer {
    return {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-hand-over-answer',
        sessionId,
        offerId,
        snapshot: revision === undefined
            ? null
            : toArenaSnapshot({ ...createInitialArenaState(1, 1_000), revision }, 'arena-1', 1_000)
    };
}

describe('the answers to an AR Eye director\'s offer', () => {
    // The director offers again until the offer settles, and a player answers each offer it hears.
    it('count a player that answered the offer again once, with its latest arena', () => {
        const answers = new ArenaDirectorOfferAnswers();
        answers.open('offer-1');

        answers.record(answer('peer', 'offer-1', 4));
        answers.record(answer('peer', 'offer-1', 5));
        answers.record(answer('late', 'offer-1', undefined));

        expect([...answers.getAnswers('offer-1').keys()]).toEqual(['peer', 'late']);
        expect(answers.getAnswers('offer-1').get('peer')?.revision).toBe(5);
        expect(answers.getAnswers('offer-1').get('late')).toBeNull();
    });

    it('take no answer to another offer, or once the offer closed', () => {
        const answers = new ArenaDirectorOfferAnswers();
        answers.open('offer-2');
        answers.record(answer('peer', 'offer-1', 4));
        expect(answers.getAnswers('offer-2').size).toBe(0);

        answers.close('offer-2');
        answers.record(answer('peer', 'offer-2', 4));

        expect(answers.getAnswers('offer-2').size).toBe(0);
    });

    // A hand-over and a new director's recovery each read the answers to their own offer.
    it('answer none to an offer that is not the open one', () => {
        const answers = new ArenaDirectorOfferAnswers();
        answers.open('offer-2');
        answers.record(answer('peer', 'offer-2', 4));

        expect(answers.getAnswers('offer-1').size).toBe(0);
        expect(answers.getAnswers('offer-2').size).toBe(1);
    });
});
