import { expect, it } from 'vitest';

import { computeWireBudgetVerdict, type WireBudgetRun } from '@shared-test/wire-meter/compute-wire-budget-verdict.ts';
import type { WireDirectionFigures, WireFigures, WireMemberFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import type { WireBudget } from '@shared-test/wire-meter/wire-budgets.ts';

const BUDGET: WireBudget = {
    subject: 'What a guest receives for each move',
    ruling: 'RW0',
    workload: 'game',
    unit: { kind: 'message', role: 'guest', topicId: 'game.move' },
    maximumBytes: { wire: 100, plain: 1_000 },
    plausibleUnitsPerSecond: { minimum: 7, maximum: 15 }
};
const NO_HTTP = { count: 0, receivedBytes: 0, sentBytes: 0 };
const NO_EXCHANGES = {
    count: 0,
    http2Count: 0,
    plainReceivedBytes: 0,
    roomRenewals: { count: 0, preflightCount: 0, compressedCount: 0, receivedBytes: 0, listedSessionCounts: [] }
};

interface GuestTraffic {
    readonly messageCount?: number;
    readonly wireBytes: number;
    readonly derivedBytes?: number;
    readonly plainBytes?: number;
}

/** Every number differs, so a figure read from the wrong stream, topic, direction or member shows. */
function toReceived(traffic: GuestTraffic): WireDirectionFigures {
    const { messageCount = 100, wireBytes, derivedBytes = wireBytes, plainBytes = 50_000 } = traffic;
    return {
        captured: { plain: plainBytes, deflated: derivedBytes, resetDeflated: 31_000 },
        platformUnnested: { plain: 42_000, deflated: 7_100, resetDeflated: 23_000 },
        fullyUnnested: { plain: 37_000, deflated: 5_300, resetDeflated: 19_000 },
        headerByteLength: 410,
        connectionByteLength: wireBytes,
        messages: [
            { topicId: 'game.move', typeId: 'move', count: messageCount, byteLength: 29_000, deflatedByteLength: 6_000 },
            { topicId: 'room.state', typeId: 'state', count: 1_700, byteLength: 21_000, deflatedByteLength: 3_000 }
        ]
    };
}

function toMember(role: string, received: GuestTraffic, sent: GuestTraffic): WireMemberFigures {
    return {
        role,
        directions: { received: toReceived(received), sent: toReceived(sent) },
        http: NO_HTTP,
        heartbeats: NO_HTTP,
        httpConnectionBytes: null,
        exchanges: NO_EXCHANGES
    };
}

function toWindow(guestReceives: GuestTraffic): WireFigures {
    return {
        workload: 'game',
        compression: 'server-default',
        run: 1,
        windowMs: 10_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: 0,
        pacingTopicId: null,
        members: [
            toMember('host', { messageCount: 130, wireBytes: 77_000 }, { messageCount: 210, wireBytes: 88_000 }),
            toMember('guest', guestReceives, { messageCount: 90, wireBytes: 66_000 })
        ]
    };
}

function toRun(window: WireFigures | undefined, failed = false): WireBudgetRun {
    return { run: 1, failed, windows: window === undefined ? [] : [window] };
}

function computeOutcome(...runs: readonly WireBudgetRun[]): string {
    return computeWireBudgetVerdict(BUDGET, runs).outcome;
}

function computeGuestOutcome(guestReceives: GuestTraffic): string {
    return computeOutcome(toRun(toWindow(guestReceives)));
}

it('is within at the limit and exceeded just above it, with the figures of what the guest received', () => {
    const { outcome, runs } = computeWireBudgetVerdict(BUDGET, [
        toRun(toWindow({ wireBytes: 10_000, derivedBytes: 9_900 })),
        { ...toRun(toWindow({ wireBytes: 10_001, derivedBytes: 9_900 })), run: 2 }
    ]);

    const figures = {
        compression: 'server-default',
        unitsPerSecond: 10,
        wireBytesPerUnit: 100,
        plainBytesPerUnit: 500,
        wireBytesPerSecond: 1_000,
        deflatedBytesPerUnit: 60,
        otherDeflatedBytesPerSecond: 390
    };
    expect(outcome).toBe('exceeded');
    expect(runs).toEqual([
        { run: 1, outcome: 'within', refusal: undefined, figures },
        {
            run: 2,
            outcome: 'exceeded',
            refusal: undefined,
            figures: { ...figures, wireBytesPerUnit: 100.01, wireBytesPerSecond: 1_000.1 }
        }
    ]);
});

it('is within only when every run is, and one run above the limit decides also beside a run without a figure', () => {
    const within = toRun(toWindow({ wireBytes: 9_000 }));
    const above = toRun(toWindow({ wireBytes: 11_000 }));
    const empty = toRun(undefined);

    expect(computeOutcome(within, within, within)).toBe('within');
    expect(computeOutcome(within, within, above)).toBe('exceeded');
    expect(computeOutcome(within, empty, within)).toBe('not-measured');
    expect(computeOutcome(empty, above)).toBe('exceeded');
    expect(computeOutcome()).toBe('not-measured');
});

it('judges no run that failed, and still gives the figures of the window it wrote', () => {
    const { outcome, runs } = computeWireBudgetVerdict(BUDGET, [toRun(toWindow({ wireBytes: 11_000 }), true)]);

    expect(outcome).toBe('not-measured');
    expect(runs[0].refusal).toContain('failed');
    expect(runs[0].figures).toMatchObject({ wireBytesPerUnit: 110, deflatedBytesPerUnit: 60 });
});

it('has no figure for a run that wrote no window of the workload or none of the member', () => {
    const window = toWindow({ wireBytes: 9_000 });

    expect(computeOutcome(toRun({ ...window, workload: 'lobby' }))).toBe('not-measured');
    expect(computeOutcome(toRun({ ...window, members: window.members.filter(({ role }) => role === 'host') })))
        .toBe('not-measured');
});

it.each([
    { messageCount: 0, outcome: 'not-measured' },
    { messageCount: 69, outcome: 'not-measured' },
    { messageCount: 70, outcome: 'within' },
    { messageCount: 150, outcome: 'within' },
    { messageCount: 151, outcome: 'not-measured' },
    { messageCount: NaN, outcome: 'not-measured' }
])('gives $outcome for a cheap window of $messageCount messages in 10 s', ({ messageCount, outcome }) => {
    expect(computeGuestOutcome({ messageCount, wireBytes: 7_000 })).toBe(outcome);
});

it('is exceeded above the limit at the slowest pace that is judged', () => {
    expect(computeGuestOutcome({ messageCount: 70, wireBytes: 9_000 })).toBe('exceeded');
});

it('does not trust a connection count that misses bytes the frames had, and does not hide lost compression', () => {
    expect(computeGuestOutcome({ wireBytes: 0, derivedBytes: 9_000 })).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: 8_729, derivedBytes: 9_000 })).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: 8_730, derivedBytes: 9_000 })).toBe('within');
    expect(computeGuestOutcome({ wireBytes: 50_000, derivedBytes: 9_000 })).toBe('exceeded');
});

it('is never within on a number that is broken or not there', () => {
    // JSON text holds a broken number as null, and that is what a figure file then gives.
    const fromFile = JSON.parse(JSON.stringify(toWindow({ wireBytes: NaN, derivedBytes: 9_000 }))) as WireFigures;

    expect(computeOutcome(toRun(fromFile))).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: 9_000, plainBytes: 0 })).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: 9_000, plainBytes: NaN })).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: NaN, derivedBytes: 9_000 })).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: 9_000, derivedBytes: NaN })).toBe('not-measured');
    expect(computeGuestOutcome({ wireBytes: 0, derivedBytes: 0 })).toBe('not-measured');
    expect(computeOutcome(toRun({ ...toWindow({ wireBytes: 9_000 }), windowMs: NaN }))).toBe('not-measured');
});
