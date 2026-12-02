import { describe, expect, it } from 'vitest';

import { computePublicationWorkloadPlan } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-plan.ts';
import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { ONE_CHURNER, POINT, QUARTER_LOSS } from './publication-workload-test-point.ts';

const UNKNOWN_LATENESS_KIND: string = 'estimated';

const MEASURED = { kind: 'measured' } as const;

/** The local point's room sending every 50 ms at its 100 ms cadence, 600 frames in 30 s, its lateness measured. */
const ABOVE_CADENCE_POINT: PublicationWorkloadParameters = { ...POINT, publishIntervalMs: 50, lateness: MEASURED };

/** The same room sending every 100 ms: one frame a cadence, 300 frames in 30 s. */
const AT_CADENCE_POINT: PublicationWorkloadParameters = { ...POINT, publishIntervalMs: 100, lateness: MEASURED };

interface BrokenBound {
    readonly bound: string;
    readonly point: PublicationWorkloadParameters;
    readonly issues: readonly Pick<RallarValidationIssue, 'path' | 'code'>[];
}

const BROKEN_BOUNDS: readonly BrokenBound[] = [
    {
        bound: 'a lateness of neither kind',
        point: { ...POINT, lateness: { kind: UNKNOWN_LATENESS_KIND } as PublicationWorkloadParameters['lateness'] },
        issues: [{ path: '$.lateness', code: 'invalid-lateness' }]
    },
    {
        bound: 'a send every 50 ms at a 100 ms cadence whose lateness is not measured',
        point: { ...ABOVE_CADENCE_POINT, lateness: { kind: 'not-measured' } },
        issues: [{ path: '$.publishIntervalMs', code: 'offer-at-or-above-cadence-unmeasured' }]
    },
    {
        bound: 'a send every cadence whose lateness is not measured',
        point: { ...AT_CADENCE_POINT, lateness: { kind: 'not-measured' } },
        issues: [{ path: '$.publishIntervalMs', code: 'offer-at-or-above-cadence-unmeasured' }]
    },
    {
        bound: 'a send every 50 ms that retains two values of its stream',
        point: { ...ABOVE_CADENCE_POINT, publication: { ...POINT.publication, retainNewest: 2 } },
        issues: [{ path: '$.publication.retainNewest', code: 'offer-at-or-above-cadence-retains-several' }]
    },
    {
        bound: 'a send every cadence under a seeded loss',
        point: { ...AT_CADENCE_POINT, loss: QUARTER_LOSS },
        issues: [{ path: '$.loss', code: 'offer-at-or-above-cadence-with-loss' }]
    },
    {
        bound: 'a send every 50 ms under churn',
        point: { ...ABOVE_CADENCE_POINT, churn: ONE_CHURNER },
        issues: [{ path: '$.churn', code: 'offer-at-or-above-cadence-with-churn' }]
    },
    {
        // The interval is under this cadence, and the cadence is the wrong value: the policy allows 60,000.
        bound: 'a cadence above the policy limit, which the interval is then not held to',
        point: { ...ABOVE_CADENCE_POINT, lateness: { kind: 'not-measured' }, publication: { ...POINT.publication, cadenceMs: 70_000 } },
        issues: [{ path: '$.publication.cadenceMs', code: 'invalid-cadence-ms' }]
    },
    {
        // A zero interval offers nothing to compare with the cadence.
        bound: 'a zero interval, which the cadence is then not held to',
        point: { ...POINT, publishIntervalMs: 0 },
        issues: [{ path: '$.publishIntervalMs', code: 'invalid-publish-interval-ms' }]
    },
    {
        // The policy refuses no retained value at all, so the regime's rule of one retained value is not checked.
        bound: 'no retained value, which the regime then does not hold to one',
        point: { ...ABOVE_CADENCE_POINT, publication: { ...POINT.publication, retainNewest: 0 } },
        issues: [{ path: '$.publication.retainNewest', code: 'invalid-retain-newest' }]
    }
];

function toPathsAndCodes(parameters: PublicationWorkloadParameters): readonly Pick<RallarValidationIssue, 'path' | 'code'>[] {
    return validatePublicationWorkloadParameters(parameters).map(({ path, code }) => ({ path, code }));
}

describe('the lateness of a point and the rate it offers against its cadence', () => {
    it('returns no issue for a point that sends every 50 ms or every cadence with its lateness measured, nor for one below the cadence that measures it', () => {
        expect(validatePublicationWorkloadParameters(ABOVE_CADENCE_POINT)).toEqual([]);
        expect(validatePublicationWorkloadParameters(AT_CADENCE_POINT)).toEqual([]);
        expect(validatePublicationWorkloadParameters({ ...POINT, lateness: MEASURED })).toEqual([]);
    });

    it('returns no issue for a point above the cadence on a granted topic', () => {
        expect(validatePublicationWorkloadParameters({
            ...ABOVE_CADENCE_POINT,
            participantCount: 5,
            topic: { kind: 'granted', unsubscribedHolderCount: 1, nonHolderCount: 1 }
        })).toEqual([]);
    });

    it('returns no issue for a point below the cadence that retains several values under loss and churn, its lateness not measured', () => {
        expect(validatePublicationWorkloadParameters({
            ...POINT,
            windowMs: 45_000,
            publication: { ...POINT.publication, retainNewest: 2 },
            loss: QUARTER_LOSS,
            churn: ONE_CHURNER
        })).toEqual([]);
    });

    it.each(BROKEN_BOUNDS)('returns the issues of $bound', ({ point, issues }) => {
        expect(toPathsAndCodes(point)).toEqual(issues);
    });

    it('returns every refusal of a point above the cadence at once, after every other issue', () => {
        expect(toPathsAndCodes({
            ...ABOVE_CADENCE_POINT,
            ttlMs: 0,
            lateness: { kind: 'not-measured' },
            publication: { ...POINT.publication, retainNewest: 3 },
            loss: QUARTER_LOSS,
            churn: { ...ONE_CHURNER, cycleCount: 1 }
        })).toEqual([
            { path: '$.ttlMs', code: 'invalid-ttl-ms' },
            { path: '$.publishIntervalMs', code: 'offer-at-or-above-cadence-unmeasured' },
            { path: '$.publication.retainNewest', code: 'offer-at-or-above-cadence-retains-several' },
            { path: '$.loss', code: 'offer-at-or-above-cadence-with-loss' },
            { path: '$.churn', code: 'offer-at-or-above-cadence-with-churn' }
        ]);
    });

    it('says why each refusal holds', () => {
        const messages = validatePublicationWorkloadParameters({
            ...ABOVE_CADENCE_POINT,
            lateness: { kind: 'not-measured' },
            publication: { ...POINT.publication, retainNewest: 2 },
            loss: QUARTER_LOSS,
            churn: ONE_CHURNER
        }).map(({ message }) => message);

        expect(messages).toEqual([
            'Expected lateness measured at a send interval of 50 ms, not longer than the publication cadence of 100 ms: ' +
            'the stage then admits fewer frames than it is offered, by the lateness of its boundaries.',
            'Expected one retained value at or above the cadence: with more, an opportunity hands on several values.',
            'Expected no loss at or above the cadence: the seed\'s draws assume every offered frame is handed on.',
            'Expected no churn at or above the cadence: a churner\'s owed frames assume every offered frame is handed on.'
        ]);
    });
});

describe('the plan of a point at or above the cadence', () => {
    it('expects at a send every 50 ms the 301 opportunities of a 100 ms grid over its 600 frames, and gates a subscriber on one frame and on no more than the 600 offered', () => {
        // 30,000 / 50 = 600 frames; the grid's boundaries over the 599 intervals of 50 ms are ceil(599 x 50 / 100) + 1 =
        // 301; 570 of 600 is 0.95; the room's two other members are each to receive 301: 602 fan-out messages.
        expect(computePublicationWorkloadPlan(ABOVE_CADENCE_POINT)).toEqual({
            offer: 'at-or-above-cadence',
            frameCount: 600,
            configuredRateHz: 20,
            roomCount: 1,
            agentCount: 3,
            subscriberCount: 2,
            stableSubscriberCount: 2,
            churningSubscriberCount: 0,
            unsubscribedHolderCount: 0,
            nonHolderCount: 0,
            expectedAdmissions: 301,
            expectedLostFrames: 0,
            expectedInboundMessages: 301,
            minExpectedInboundMessages: 1,
            minAcceptedSends: 1,
            minStagedSends: 570,
            maxInboundMessages: 600,
            logicalFanoutMessages: 602
        });
    });

    it('expects at a send every cadence one opportunity for each of its 300 frames, and still gates on one admitted and one received', () => {
        // ceil(299 x 100 / 100) + 1 = 300; 285 of 300 is 0.95.
        expect(computePublicationWorkloadPlan(AT_CADENCE_POINT)).toMatchObject({
            offer: 'at-or-above-cadence',
            frameCount: 300,
            expectedAdmissions: 300,
            expectedInboundMessages: 300,
            minExpectedInboundMessages: 1,
            minAcceptedSends: 1,
            minStagedSends: 285,
            maxInboundMessages: 300
        });
    });

    it('counts every publisher\'s frames in a subscriber\'s ceiling: two publishers of 600 frames offer it 1,200', () => {
        expect(computePublicationWorkloadPlan({ ...ABOVE_CADENCE_POINT, publisherCount: 2 })).toMatchObject({
            expectedInboundMessages: 602,
            minExpectedInboundMessages: 1,
            maxInboundMessages: 1_200
        });
    });

    it('keeps every number of a point below the cadence whether it measures its lateness or not, its ceiling the frames it expects', () => {
        const plan = computePublicationWorkloadPlan(POINT);

        expect(computePublicationWorkloadPlan({ ...POINT, lateness: MEASURED })).toEqual(plan);
        expect(plan).toMatchObject({
            offer: 'below-cadence',
            expectedAdmissions: 60,
            minAcceptedSends: 57,
            minStagedSends: 57,
            maxInboundMessages: 60
        });
    });
});
