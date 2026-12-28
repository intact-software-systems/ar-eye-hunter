import { expect, it } from 'vitest';

import {
    computeWireBudgetVerdicts,
    type WireBudgetRun
} from '@shared-test/wire-meter/compute-wire-budget-verdicts.ts';
import type { WireFigures, WireStreamFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import type { WireBudget } from '@shared-test/wire-meter/wire-budgets.ts';

const BUDGET: WireBudget = {
    subject: 'What a guest receives for each move',
    ruling: 'RW0',
    workload: 'game',
    role: 'guest',
    messageTopicId: 'game.move',
    maximumBytesPerMessage: 100,
    plausibleMessagesPerSecond: { minimum: 8, maximum: 15 }
};
const MESSAGES_IN_TEN_SECONDS = 100;

interface GuestTraffic {
    readonly messageCount?: number;
    readonly wireBytes: number;
    readonly derivedBytes?: number;
}

function toStream(plain: number, deflated: number): WireStreamFigures {
    return { plain, deflated, resetDeflated: deflated };
}

function toWindow(traffic: GuestTraffic): WireFigures {
    const { messageCount = MESSAGES_IN_TEN_SECONDS, wireBytes, derivedBytes = wireBytes } = traffic;
    const stream = toStream(50_000, derivedBytes);
    const http = { count: 0, receivedBytes: 0, sentBytes: 0 };
    const direction = {
        captured: stream,
        platformUnnested: stream,
        fullyUnnested: stream,
        headerByteLength: 0,
        connectionByteLength: wireBytes
    };
    const toMessages = (topicId: string, count: number) => ({
        topicId,
        typeId: 'any',
        count,
        byteLength: 0,
        deflatedByteLength: 0
    });
    return {
        workload: 'game',
        compression: 'server-default',
        run: 1,
        windowMs: 10_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: 0,
        pacingTopicId: null,
        members: [{
            role: 'guest',
            directions: {
                received: {
                    ...direction,
                    messages: [toMessages('game.move', messageCount), toMessages('room.state', 1_000)]
                },
                sent: { ...direction, messages: [toMessages('game.move', 1_000)] }
            },
            http,
            heartbeats: http
        }]
    };
}

function toRuns(...windows: readonly (WireFigures | undefined)[]): readonly WireBudgetRun[] {
    return windows.map((window, index) => ({ run: index + 1, windows: window === undefined ? [] : [window] }));
}

function computeOutcome(...windows: readonly (WireFigures | undefined)[]): string {
    return computeWireBudgetVerdicts([BUDGET], toRuns(...windows))[0].outcome;
}

it('is within at the limit and exceeded just above it, with the figures of the run', () => {
    const [verdict] = computeWireBudgetVerdicts(
        [BUDGET],
        toRuns(toWindow({ wireBytes: 10_000 }), toWindow({ wireBytes: 10_001 }))
    );

    expect(verdict).toEqual({
        budget: BUDGET,
        outcome: 'exceeded',
        runs: [
            { run: 1, outcome: 'within', wireBytesPerMessage: 100, plainBytesPerMessage: 500, messagesPerSecond: 10 },
            {
                run: 2,
                outcome: 'exceeded',
                wireBytesPerMessage: 100.01,
                plainBytesPerMessage: 500,
                messagesPerSecond: 10
            }
        ]
    });
});

it('is within only when every run is, and one run above the limit decides also beside a run without a figure', () => {
    const within = toWindow({ wireBytes: 9_000 });
    const above = toWindow({ wireBytes: 11_000 });

    expect(computeOutcome(within, within, within)).toBe('within');
    expect(computeOutcome(within, within, above)).toBe('exceeded');
    expect(computeOutcome(within, undefined, within)).toBe('not-measured');
    expect(computeOutcome(undefined, above)).toBe('exceeded');
    expect(computeOutcome()).toBe('not-measured');
});

it('has no figure for a run that wrote no window of the workload or none of the member', () => {
    const window = toWindow({ wireBytes: 9_000 });

    expect(computeOutcome({ ...window, workload: 'lobby' })).toBe('not-measured');
    expect(computeOutcome({ ...window, members: window.members.map((member) => ({ ...member, role: 'host' })) }))
        .toBe('not-measured');
});

it.each([
    { messageCount: 0, outcome: 'not-measured' },
    { messageCount: 79, outcome: 'not-measured' },
    { messageCount: 80, outcome: 'within' },
    { messageCount: 150, outcome: 'within' },
    { messageCount: 151, outcome: 'not-measured' }
])('gives $outcome for a cheap window of $messageCount messages in 10 s', ({ messageCount, outcome }) => {
    expect(computeOutcome(toWindow({ messageCount, wireBytes: 5_000 }))).toBe(outcome);
});

it('does not trust a connection count that misses bytes the frames had, and does not hide lost compression', () => {
    expect(computeOutcome(toWindow({ wireBytes: 0, derivedBytes: 9_000 }))).toBe('not-measured');
    expect(computeOutcome(toWindow({ wireBytes: 8_819, derivedBytes: 9_000 }))).toBe('not-measured');
    expect(computeOutcome(toWindow({ wireBytes: 8_820, derivedBytes: 9_000 }))).toBe('within');
    expect(computeOutcome(toWindow({ wireBytes: 50_000, derivedBytes: 9_000 }))).toBe('exceeded');
});
