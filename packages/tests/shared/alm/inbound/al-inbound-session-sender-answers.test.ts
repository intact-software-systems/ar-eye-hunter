import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '../../../setup-browser-indexeddb.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';
import { toAskedRanges } from './session-ask-port.ts';
import { session } from './session-copies.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 16, 12));
});

afterEach(() => {
    vi.useRealTimers();
});

const STEP_MS = 250;
const FOR_OTHERS = 4;
/** The sender's priors: it sent 4 only to others, as the record of 5 says. */
const PRIOR_SEQ: Readonly<Record<number, number>> = { 1: 0, 2: 1, 3: 2, 5: 3, 6: 5, 7: 6 };

interface Copy {
    readonly atMs: number;
    readonly seq: number;
    readonly ttlMs: number;
}

/**
 * The copies that reach the page, and those the sender still has to answer an ask with.
 * - `with-a-start`: 3 and 6 are lost on the way; the sender still has 3, not 6.
 * - `met-late`: the page meets the conversation at 5, which expires before any answer could come; the sender still has
 *   1 to 3.
 * - `split`: 7 opens a gap of 3 to 6 before 5 arrives and says that 4 was sent only to others; the sender still has 3 and 6.
 */
const SCENARIOS: Readonly<Record<'with-a-start' | 'met-late' | 'split', { readonly arrivals: readonly Copy[]; readonly stillHeld: readonly number[]; }>> = {
    'with-a-start': {
        arrivals: [{ atMs: 0, seq: 1, ttlMs: 60_000 }, { atMs: 250, seq: 2, ttlMs: 60_000 }, { atMs: 750, seq: 5, ttlMs: 60_000 }, {
            atMs: 1_000,
            seq: 7,
            ttlMs: 60_000
        }],
        stillHeld: [3]
    },
    'met-late': { arrivals: [{ atMs: 0, seq: 5, ttlMs: 500 }], stillHeld: [1, 2, 3] },
    split: {
        arrivals: [{ atMs: 0, seq: 1, ttlMs: 60_000 }, { atMs: 250, seq: 2, ttlMs: 60_000 }, { atMs: 500, seq: 7, ttlMs: 60_000 }, {
            atMs: 750,
            seq: 5,
            ttlMs: 60_000
        }],
        stillHeld: [3, 6]
    }
};

/** When the page first holds a record that says 4 was sent only to others: until then, asking for it is right. */
function computeToldOthersAtMs(arrivals: readonly Copy[]): number {
    return Math.min(...arrivals.filter(({ seq }) => PRIOR_SEQ[seq]! < FOR_OTHERS && FOR_OTHERS < seq).map(({ atMs }) => atMs));
}

/**
 * A sender that answers: a sequence it still has comes again one step after the page asked for it, but the answers to
 * the first two asks for it are lost. 15 s covers every wait a gap may take.
 */
async function runAnsweringSender(
    scenario: keyof typeof SCENARIOS,
    storage: InboundTestStorage
): Promise<{ readonly delivered: readonly number[]; readonly asksForOthers: number; }> {
    const { arrivals, stillHeld } = SCENARIOS[scenario];
    const toldOthersAtMs = computeToldOthersAtMs(arrivals);
    const name = `sender-answers-${scenario}-${storage}`;
    const delivered: number[] = [];
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        effectWorkerId: name,
        // A database of its own: one an earlier run filled would hold this run's copies already, and ask for nothing.
        stores: createInboundTestStores({
            namespace: name,
            storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: `${name}-${crypto.randomUUID()}`
        }),
        gateDispatch: async (msg) => {
            delivered.push(msg.ordering!.seq!);
        }
    });
    const answers: Copy[] = [];
    const asks = new Map<number, number>();
    for (let atMs = 0; atMs <= 15_000; atMs += STEP_MS) {
        vi.setSystemTime(Date.UTC(2026, 11, 16, 12) + atMs);
        for (const { seq, ttlMs } of [...arrivals, ...answers].filter((copy) => copy.atMs === atMs)) {
            const msg = session({ orderingKey: 'chat', seq, priorSeq: PRIOR_SEQ[seq]!, ttlMs });
            await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
        }
        const sentBefore = fixture.controlSends.length;
        await runInboundWorkDueNow(fixture);
        const ranges = toAskedRanges(fixture.controlSends.slice(sentBefore).flat());
        const counted = atMs < toldOthersAtMs ? stillHeld : [FOR_OTHERS, ...stillHeld];
        for (const seq of counted.filter((seq) => ranges.some((range) => range.from <= seq && seq <= range.to))) {
            asks.set(seq, (asks.get(seq) ?? 0) + 1);
            if (seq !== FOR_OTHERS && asks.get(seq)! > 2) {
                answers.push({ atMs: atMs + STEP_MS, seq, ttlMs: 60_000 });
            }
        }
    }
    return { delivered, asksForOthers: asks.get(FOR_OTHERS) ?? 0 };
}

it.each<InboundTestStorage>(['memory', 'indexeddb'])('gets what its sender still has by asking until it is answered (%s)', async (storage) => {
    const { delivered } = await runAnsweringSender('with-a-start', storage);

    expect(delivered.slice(0, 4)).toEqual([1, 2, 3, 5]);
});

it.each(
    [
        { scenario: 'with-a-start', storage: 'memory' },
        { scenario: 'with-a-start', storage: 'indexeddb' },
        { scenario: 'met-late', storage: 'memory' },
        { scenario: 'met-late', storage: 'indexeddb' },
        { scenario: 'split', storage: 'memory' },
        { scenario: 'split', storage: 'indexeddb' }
    ] as const
)('never asks for what a record said was sent only to others ($scenario, $storage)', async ({ scenario, storage }) => {
    const { asksForOthers } = await runAnsweringSender(scenario, storage);

    expect(asksForOthers).toBe(0);
});
