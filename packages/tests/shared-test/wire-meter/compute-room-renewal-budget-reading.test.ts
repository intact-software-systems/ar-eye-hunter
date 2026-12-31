import { expect, it } from 'vitest';

import { computeWireBudgetVerdict } from '@shared-test/wire-meter/compute-wire-budget-verdict.ts';
import type { WireExchangeFigures, WireFigures, WireMemberFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import type { WireBudget } from '@shared-test/wire-meter/wire-budgets.ts';

const BUDGET: WireBudget = {
    subject: 'What a member of an idle room receives for each renewal',
    ruling: 'RW0',
    workload: 'idle',
    unit: { kind: 'room-renewal', memberCount: 2 },
    maximumBytes: { wire: 200, plain: 1_000 },
    plausibleUnitsPerSecond: { minimum: 0.8, minimumToExceed: 0.8, maximum: 1.1 }
};
const RENEWALS = 100;

interface MemberTraffic {
    readonly renewals?: Partial<WireExchangeFigures['roomRenewals']>;
    readonly exchanges?: Partial<WireExchangeFigures>;
    readonly httpWireBytes?: number;
    /** What the browser says its answers were on the wire. */
    readonly httpReceivedBytes?: number;
    readonly webSocketWireBytes?: number;
}

/** 200 B on the wire and 1,000 B before compression a renewal; every other number is one that no figure may come from. */
function toMember(traffic: MemberTraffic = {}): WireMemberFigures {
    const { httpWireBytes = 19_000, httpReceivedBytes = 17_000, webSocketWireBytes = 1_000 } = traffic;
    const stream = { plain: 1_800, deflated: 900, resetDeflated: 990 };
    const direction = { captured: stream, platformUnnested: stream, fullyUnnested: stream, messages: [] };
    return {
        role: 'member',
        directions: {
            received: { ...direction, headerByteLength: 200, connectionByteLength: webSocketWireBytes },
            sent: { ...direction, headerByteLength: 7_000, connectionByteLength: 80_000 }
        },
        httpConnectionBytes: { received: httpWireBytes, sent: 70_000 },
        http: { count: 103, receivedBytes: httpReceivedBytes, sentBytes: 60_000 },
        heartbeats: { count: 103, receivedBytes: 16_000, sentBytes: 50_000 },
        exchanges: {
            count: 206,
            http2Count: 206,
            plainReceivedBytes: 98_000,
            ...traffic.exchanges,
            roomRenewals: {
                count: RENEWALS,
                preflightCount: RENEWALS,
                compressedCount: RENEWALS,
                receivedBytes: 16_000,
                listedSessionCounts: [2],
                ...traffic.renewals
            }
        }
    };
}

function toWindow(...members: readonly WireMemberFigures[]): WireFigures {
    return {
        workload: 'idle',
        compression: 'server-default',
        run: 1,
        windowMs: 100_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: 0,
        pacingTopicId: null,
        members
    };
}

function computeRun(...members: readonly WireMemberFigures[]) {
    return computeWireBudgetVerdict(BUDGET, [{ run: 1, failed: false, windows: [toWindow(...members)] }]).runs[0];
}

it('divides all that the members received by their renewals, and is within at both limits', () => {
    expect(computeRun(toMember(), toMember())).toEqual({
        run: 1,
        outcome: 'within',
        refusal: undefined,
        figures: {
            compression: 'server-default',
            unitsPerSecond: 1,
            wireBytesPerUnit: 200,
            plainBytesPerUnit: 1_000,
            wireBytesPerSecond: 200,
            deflatedBytesPerUnit: 160,
            otherDeflatedBytesPerSecond: 40
        }
    });
});

it.each<{ limit: string; traffic: MemberTraffic; }>([
    { limit: 'on the wire over HTTP', traffic: { httpWireBytes: 19_002 } },
    { limit: 'on the wire over the WebSocket', traffic: { webSocketWireBytes: 1_002 } },
    { limit: 'before compression', traffic: { exchanges: { plainReceivedBytes: 98_002 } } }
])('is exceeded just above the limit $limit', ({ traffic }) => {
    expect(computeRun(toMember(), toMember(traffic)).outcome).toBe('exceeded');
});

it.each<{ condition: string; traffic: MemberTraffic; reason: string; }>([
    { condition: 'answers that list another number of members', traffic: { renewals: { listedSessionCounts: [2, 1] } }, reason: 'listed 2, 1' },
    { condition: 'an answer that lists none', traffic: { renewals: { listedSessionCounts: [2, null] } }, reason: 'listed 2, none' },
    { condition: 'an answer that came another way than HTTP/2', traffic: { exchanges: { http2Count: 205 } }, reason: '205 of 206' },
    { condition: 'preflights that are not there', traffic: { renewals: { preflightCount: 98 } }, reason: '98 preflights' },
    { condition: 'more preflights than renewals', traffic: { renewals: { preflightCount: 102 } }, reason: '102 preflights' },
    { condition: 'a count that misses bytes the browser got', traffic: { httpWireBytes: 16_300 }, reason: 'counted 17300 B' },
    { condition: 'a count that is broken', traffic: { httpWireBytes: NaN }, reason: 'counted NaN B' },
    { condition: 'answers that Caddy left uncompressed', traffic: { renewals: { compressedCount: 99 } }, reason: '99 of 100' },
    { condition: 'a WebSocket that compresses nothing', traffic: { webSocketWireBytes: 1_800, httpWireBytes: 17_000 }, reason: 'WebSocket' }
])('is not measured, and never within, with $condition', ({ traffic, reason }) => {
    const run = computeRun(toMember(), toMember(traffic));

    expect(run.outcome).toBe('not-measured');
    expect(run.refusal).toContain(reason);
});

it.each<{ lost: string; traffic: MemberTraffic; }>([
    { lost: 'Caddy\'s', traffic: { renewals: { compressedCount: 0 }, httpWireBytes: 90_000, httpReceivedBytes: 88_000 } },
    { lost: 'the WebSocket\'s', traffic: { webSocketWireBytes: 2_200 } }
])('is exceeded when $lost compression is gone and the limit does not hold without it', ({ traffic }) => {
    expect(computeRun(toMember(), toMember(traffic)).outcome).toBe('exceeded');
});

it('allows a preflight at each edge of the window without its request', () => {
    expect(computeRun(toMember({ renewals: { preflightCount: 99 } }), toMember({ renewals: { preflightCount: 101 } })).outcome)
        .toBe('within');
});

it.each([1, 3])('is not measured in a room of %i', (memberCount) => {
    const run = computeRun(...Array.from({ length: memberCount }, () => toMember()));

    expect(run).toMatchObject({ outcome: 'not-measured', refusal: expect.stringContaining(`${memberCount} members`) });
});

it.each([
    { count: 0, outcome: 'not-measured' },
    { count: 79, outcome: 'not-measured' },
    { count: 111, outcome: 'not-measured' }
])('is not measured at $count renewals in 100 s', ({ count, outcome }) => {
    const member = toMember({ renewals: { count, preflightCount: count, compressedCount: count } });

    expect(computeRun(member, member).outcome).toBe(outcome);
});
