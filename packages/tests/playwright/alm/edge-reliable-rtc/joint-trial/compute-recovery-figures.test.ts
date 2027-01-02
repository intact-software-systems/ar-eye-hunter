import { describe, expect, it } from 'vitest';

import { computeRecoveryFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-recovery-figures.ts';
import {
    createTrialParticipant,
    createTrialRun,
    createTrialSend,
    TRIAL_STARTED_AT_MS
} from '../edge-trial-run-fixture.ts';

const FREED_AT_MS = TRIAL_STARTED_AT_MS + 45_000;
const SLOW_PAGE = {
    name: 'c',
    shareOfPairs: 0.6,
    linksBefore: {},
    linksAfter: {},
    slowedAtMs: TRIAL_STARTED_AT_MS + 15_000,
    freedAtMs: FREED_AT_MS
};
const COUNTED_AT_MS = FREED_AT_MS + 15_000;

describe('how a room recovers after its slowed page is fast again', () => {
    it('tells only the messages sent from 15 s after it, and by which carrier they came', () => {
        const figures = computeRecoveryFigures(createTrialRun([
            createTrialParticipant('a', {
                sends: [
                    createTrialSend({ key: 'a-1', atMs: COUNTED_AT_MS - 1, audience: ['b', 'c'] }),
                    createTrialSend({ key: 'a-2', atMs: COUNTED_AT_MS, audience: ['b', 'c'] }),
                    createTrialSend({ key: 'a-3', atMs: COUNTED_AT_MS + 1_000, audience: ['b', 'c'] })
                ]
            }),
            createTrialParticipant('b', {
                receipts: [
                    { key: 'a-1', atMs: COUNTED_AT_MS + 7_000, way: 'rtc' },
                    { key: 'a-2', atMs: COUNTED_AT_MS + 40, way: 'rtc' },
                    { key: 'a-3', atMs: COUNTED_AT_MS + 9_100, way: 'ws' }
                ]
            }),
            createTrialParticipant('c')
        ], { slowPage: SLOW_PAGE }));

        expect(figures).toEqual({
            pairs: 2,
            medianMs: 40,
            p95Ms: 8_100,
            shareByServer: 0.5,
            shareLaterThan3s: 0.5,
            hasRecovered: false
        });
    });

    it('leaves out what the slowed page sent and was sent, and names a pair that never got its message', () => {
        const figures = computeRecoveryFigures(createTrialRun([
            createTrialParticipant('a', { sends: [createTrialSend({ atMs: COUNTED_AT_MS, audience: ['b', 'c'] })] }),
            createTrialParticipant('b'),
            createTrialParticipant('c', {
                sends: [createTrialSend({ key: 'c-1', atMs: COUNTED_AT_MS, audience: ['a', 'b'] })]
            })
        ], { slowPage: SLOW_PAGE }));

        expect(figures).toEqual({
            pairs: 1,
            medianMs: 'never',
            p95Ms: 'never',
            shareByServer: 0,
            shareLaterThan3s: 1,
            hasRecovered: false
        });
    });

    it.each([
        { laterThan3s: 0, medianMs: 999, hasRecovered: true },
        { laterThan3s: 0, medianMs: 1_000, hasRecovered: false },
        { laterThan3s: 1, medianMs: 40, hasRecovered: false }
    ])('has recovered only with a median under 1 s and fewer than a tenth later than 3 s: %o', (room) => {
        const keys = Array.from({ length: 10 }, (_, index) => `a-${index + 1}`);
        const figures = computeRecoveryFigures(createTrialRun([
            createTrialParticipant('a', {
                sends: keys.map((key) => createTrialSend({ key, atMs: COUNTED_AT_MS, audience: ['b'] }))
            }),
            createTrialParticipant('b', {
                receipts: keys.map((key, index) => ({
                    key,
                    atMs: COUNTED_AT_MS + (index < room.laterThan3s ? 3_001 : room.medianMs),
                    way: 'rtc'
                }))
            })
        ], { slowPage: SLOW_PAGE }));

        expect(figures).toMatchObject({ medianMs: room.medianMs, hasRecovered: room.hasRecovered });
    });

    it('tells nothing where no page was slowed', () => {
        expect(computeRecoveryFigures(createTrialRun([createTrialParticipant('a')]))).toBeUndefined();
    });
});
