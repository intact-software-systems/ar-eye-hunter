import { describe, expect, it } from 'vitest';

import type { EdgeTrialArm, EdgeTrialHop } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import {
    computeEdgeTrialRounds,
    computeLateShare,
    computeSignFlipPValue,
    toJudgedEdgeTrialRun
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-verdict.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';
import { createTrialParticipant, createTrialRun, createTrialSend } from './edge-trial-run-fixture.ts';

const RATE_REFUSAL = '{"kind":"unroutable","reason":"rate-limited"}';
const CONGESTION_REFUSAL = '{"kind":"refused","reason":"congested"}';
const ROUTE_REFUSAL = '{"kind":"unroutable","reason":"no-route"}';

const GOOD_NETWORK = createTrialRun([]).network;

interface RoundCase {
    readonly name: string;
    readonly today: Partial<Omit<EdgeTrialRun, 'participants'>> & Partial<Pick<EdgeTrialParticipant, 'refusals' | 'contactedHosts'>>;
    readonly verdict: 'counted' | 'void';
}

const ROUND_CASES: readonly RoundCase[] = [
    { name: 'counts a round whose host was 90 % busy', today: { hostBusyShare: 0.9 }, verdict: 'counted' },
    { name: 'voids a round whose host was busier than that', today: { hostBusyShare: 0.901 }, verdict: 'void' },
    { name: 'voids a round with a rate refusal', today: { refusals: { [RATE_REFUSAL]: 1 } }, verdict: 'void' },
    { name: 'voids a round with a congestion refusal', today: { refusals: { [CONGESTION_REFUSAL]: 1 } }, verdict: 'void' },
    { name: 'counts a round with a refusal for want of a route', today: { refusals: { [ROUTE_REFUSAL]: 9 } }, verdict: 'counted' },
    {
        name: 'counts a round with a congestion refusal on a network that was made bad, which is what the round measures',
        today: { refusals: { [CONGESTION_REFUSAL]: 1 }, network: { ...GOOD_NETWORK, condition: 'poor' } },
        verdict: 'counted'
    },
    {
        name: 'voids a round in which some traffic went beside the relays',
        today: { network: { ...GOOD_NETWORK, bypassIssues: ['no peer connection sent through it'] } },
        verdict: 'void'
    },
    {
        name: 'counts a round whose pages contacted their own server and the relay before the API',
        today: { contactedHosts: ['localhost:5199', 'localhost:18091'] },
        verdict: 'counted'
    },
    {
        name: 'voids a round in which a page contacted the API past its relay',
        today: { contactedHosts: ['localhost:5199', 'localhost:18091', 'localhost:18092'] },
        verdict: 'void'
    }
];

describe('the rounds of an edge trial', () => {
    it.each(ROUND_CASES)('$name, for both arms though one alone had it', ({ today, verdict }) => {
        const { refusals = {}, contactedHosts = [], ...observed } = today;
        const runs = [
            createRun('today', 1_020, observed, { refusals, contactedHosts }),
            createRun('ends-only', 1_020),
            createRun('today', 1_021),
            createRun('ends-only', 1_021)
        ];

        const rounds = computeEdgeTrialRounds(runs.map((run) => toJudgedEdgeTrialRun('7-slow', run)), ['today', 'ends-only']);

        expect(rounds.map((round) => [round.seed, round.verdict, round.runs.map(({ arm }) => arm)])).toEqual([
            [1_020, verdict, ['today', 'ends-only']],
            [1_021, 'counted', ['today', 'ends-only']]
        ]);
    });

    it('blames a congestion refusal on the closed link at its ends, and on the run elsewhere', () => {
        const congested = { [CONGESTION_REFUSAL]: 1 };
        const toVoidReasons = (refusedSessionId: string, refusals: Readonly<Record<string, number>>) =>
            toJudgedEdgeTrialRun(
                'silent',
                createTrialRun(
                    ['s', 'x', 'r'].map((sessionId) => createTrialParticipant(sessionId, sessionId === refusedSessionId ? { refusals } : {})),
                    {
                        closedLink: {
                            effect: { link: ['x', 'r'], pathPairs: [], deadEndPairs: [] },
                            probePair: { from: 's', to: 'r' },
                            closedAtMs: 0,
                            releasedAtMs: 1
                        }
                    }
                )
            ).voidReasons;

        expect(toVoidReasons('x', congested)).toEqual([]);
        expect(toVoidReasons('s', congested)).toEqual([CONGESTION_REFUSAL]);
        expect(toVoidReasons('x', { [RATE_REFUSAL]: 1 })).toEqual([RATE_REFUSAL]);
    });

    it('voids a run in which a frame still came over the closed link', () => {
        const toVoidReasons = (receivedAtMs: number) => {
            const hop = toLinkHop(receivedAtMs);
            const linkObservation = { roomViews: [], hops: [hop], deadLinkReportsAtMs: [], probeSends: [], probeReceipts: [] };
            return toJudgedEdgeTrialRun(
                'closed',
                createTrialRun([createTrialParticipant('x'), createTrialParticipant('r', { linkObservation })], {
                    closedLink: {
                        effect: { link: ['x', 'r'], pathPairs: [], deadEndPairs: [] },
                        probePair: { from: 's', to: 'r' },
                        closedAtMs: 10_000,
                        releasedAtMs: 20_000
                    }
                })
            ).voidReasons;
        };

        expect(toVoidReasons(10_400)).toEqual([]);
        expect(toVoidReasons(12_000)).toEqual(['1 frame(s) over the closed link']);
        expect(toVoidReasons(20_000)).toEqual([]);
    });

    it('does not count a round that lacks an arm', () => {
        const run = toJudgedEdgeTrialRun('7-slow', createRun('today', 1_020));

        expect(computeEdgeTrialRounds([run], ['today', 'ends-only'])).toMatchObject([{ seed: 1_020, verdict: 'incomplete' }]);
    });
});

describe('the delays a judged run is read for', () => {
    it('are of every counted pair, with one that never came later than any that did', () => {
        const receipt = { key: 'a-1', atMs: 120_040, way: 'first-copy' } as const;
        const run = createTrialRun([
            createTrialParticipant('a', { sends: [createTrialSend()] }),
            createTrialParticipant('b', { receipts: [receipt] }),
            createTrialParticipant('c')
        ]);

        const { pairDelaysMs } = toJudgedEdgeTrialRun('7-slow', run);

        expect(pairDelaysMs).toEqual([40, Infinity]);
        expect(computeLateShare(pairDelaysMs, 39)).toBe(1);
        expect(computeLateShare(pairDelaysMs, 40)).toBe(0.5);
    });
});

describe('the exact one-sided sign-flip test', () => {
    // By hand: of the 8 signings of 3, 2 and 1, whose sum is 6, one reaches 6, two reach 4 and three reach 2.
    it.each([
        { differences: [3, 2, 1], expected: 1 / 8 },
        { differences: [3, 2, -1], expected: 2 / 8 },
        { differences: [3, -2, 1], expected: 3 / 8 },
        { differences: [-3, -2, -1], expected: 1 },
        { differences: [0, 0], expected: 1 },
        // 0.1 + 0.2 - 0.3 is not 0 to a computer, and its mirror is the same sum on paper.
        { differences: [0.1, 0.2, -0.3], expected: 5 / 8 },
        { differences: Array.from({ length: 12 }, () => 0.1), expected: 1 / 4_096 }
    ])('gives $expected for $differences', ({ differences, expected }) => {
        expect(computeSignFlipPValue(differences)).toBe(expected);
    });

    it('has no answer without a round', () => {
        expect(computeSignFlipPValue([])).toBeUndefined();
    });
});

function toLinkHop(atMs: number): EdgeTrialHop {
    return {
        atMs,
        direction: 'received',
        typeId: 'edge.trial.data.v1',
        messageId: 'm',
        originSessionId: 'x',
        fromSessionId: 'x',
        toSessionId: 'r',
        onlyRecipient: undefined,
        key: undefined
    };
}

function createRun(
    arm: EdgeTrialArm,
    seed: number,
    observed: Partial<Omit<EdgeTrialRun, 'participants'>> = {},
    page: Partial<EdgeTrialParticipant> = {}
): EdgeTrialRun {
    const run = createTrialRun([createTrialParticipant('a', { sends: [createTrialSend()], ...page })], observed);
    return { ...run, input: { ...run.input, arm, seed } };
}
