import { describe, expect, it } from 'vitest';

import { createRelicGame, toPublicRelicSnapshot } from '@relic-hunters/mod.ts';

import { RelicCommandRefusedError } from '../../../apps/relic-hunters-v1/src/game/api.ts';
import { toFailedRelicCommandPhase } from '../../../apps/relic-hunters-v1/src/game/to-relic-command-phase.ts';

const NO_REVIEW = 'There is no review to continue.';

describe('A refused request to continue the review', () => {
    it.each(
        [
            { phase: 'planning', result: 'accepted', error: undefined },
            { phase: 'review', result: 'refused', error: NO_REVIEW }
        ] as const
    )('is $result while the page shows $phase', ({ phase, result, error }) => {
        const snapshot = { ...toPublicRelicSnapshot(createRelicGame('game', 'expedition', 1_000)), phase };
        const refusal = new RelicCommandRefusedError('rule-refused', NO_REVIEW);
        expect(toFailedRelicCommandPhase('continue-review', refusal, snapshot)).toMatchObject({ phase: 'ready', result, error });
    });
});
