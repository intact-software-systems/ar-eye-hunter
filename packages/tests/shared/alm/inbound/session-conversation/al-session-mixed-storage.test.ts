import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { toToldSkipListener } from '../told-skip-port.ts';

const START_MS = 1_800_000_000_000;

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Stated limit (ruling 2026-12-19): the sender refuses a room send whose stored setting differs from its track's, but
 * an app that numbers its own messages has no head to fix the setting on. Its receiver keeps stored (`local-inbox`) and
 * unstored copies in separate records, so a conversation that mixes them is heard out of order and told skips of
 * messages it then hears. These are the orders and notices such a conversation gets today.
 */
describe('a self-numbered conversation that mixes stored and unstored copies (stated limit)', () => {
    it.each([
        {
            shape: 'v1 L2 v3',
            stored: [2],
            heard: ['1', 'skip started-here 1-1', 'skip gave-up 2-2', '2', '3']
        },
        {
            shape: 'L1 v2 L3',
            stored: [1, 3],
            heard: ['1', 'skip gave-up 2-2', 'skip started-here 1-1', '3', '2']
        },
        {
            shape: 'v1 v2 L3 v4',
            stored: [3],
            heard: ['1', '2', 'skip started-here 1-2', 'skip gave-up 3-3', '3', '4']
        }
    ])('$shape is heard as it is today', async ({ shape, stored, heard }) => {
        expect(await toHeardConversation(shape, stored)).toEqual(heard);
    });
});

/** Admits seq 1..n of one conversation, `stored` ones as `local-inbox`, then runs its work for 15 s. */
async function toHeardConversation(shape: string, stored: readonly number[]): Promise<readonly string[]> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
    const heard: string[] = [];
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        orderingObserver: 'addressed',
        canDispatchMessage: () => true,
        stores: createInboundTestStores({
            namespace: `mixed-${shape}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        volatileStores: createVolatileALInboundRuntimeStores(
            { namespace: `mixed-volatile-${shape}` },
            new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS)
        ),
        random: () => 0,
        effectWorkerId: `mixed-${shape}`,
        gateDispatch: async (msg) => {
            heard.push(`${msg.ordering?.seq}`);
        },
        ...toToldSkipListener((skip) => heard.push(`skip ${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`))
    });
    await fixture.runtime.ready();
    const last = shape.split(' ').length;
    for (let seq = 1; seq <= last; seq += 1) {
        const durability = stored.includes(seq) ? 'local-inbox' as const : undefined;
        await fixture.runtime.admitIncomingMessage(
            session({ orderingKey: 'chat', seq, priorSeq: seq - 1, durability }),
            INBOUND_TEST_SOURCE
        );
        await runInboundWorkDueNow(fixture);
    }
    for (let atMs = 250; atMs <= 15_000; atMs += 250) {
        vi.setSystemTime(START_MS + atMs);
        await runInboundWorkDueNow(fixture);
    }
    fixture.runtime.dispose();
    return heard;
}
