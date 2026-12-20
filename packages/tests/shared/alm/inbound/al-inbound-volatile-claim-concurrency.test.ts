import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    yieldToStorage,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';

// Experiment: the volatile inbound lane runs up to N unordered claims of a batch at once; ordered claims keep their
// serial order, and N = 1 is today's one-claim-at-a-time loop.
describe('the volatile inbound lane with an unordered claim concurrency', () => {
    it('starts a second unordered claim while the first one is still held (N = 4)', async () => {
        const receiver = createReceiver('concurrency-4', 4);
        const [first, second] = [toVolatile('u-1'), toVolatile('u-2')];
        await admitHeldBack(receiver, [first, second]);

        const run = runRounds(receiver);
        await vi.waitFor(() => expect(receiver.entered).toEqual(['u-1', 'u-2']));
        expect(receiver.fixture.deliveredMessages.map((msg) => msg.id.msgId)).not.toContain('u-1');

        receiver.release('u-1');
        await run;
        await runRounds(receiver);
        expect(receiver.fixture.deliveredMessages.map((msg) => msg.id.msgId).sort()).toEqual(['u-1', 'u-2']);
    });

    it('keeps an ordered track serial while an unordered claim runs beside it (N = 4)', async () => {
        const receiver = createReceiver('concurrency-ordered', 4);
        const track = [1, 2, 3].map((seq) => toVolatile(`a-${seq}`, seq));
        const unordered = toVolatile('u-1');
        await admitHeldBack(receiver, [...track, unordered]);

        const run = runRounds(receiver);
        // The unordered claim starts with the batch; the ordered head runs in its own turn beside it.
        await vi.waitFor(() => expect([...receiver.entered].sort()).toEqual(['a-1', 'u-1']));
        await settleTurns();
        expect([...receiver.entered].sort()).toEqual(['a-1', 'u-1']);

        receiver.release('a-1');
        receiver.release('u-1');
        await run;
        await runRounds(receiver);
        expect(receiver.entered.slice(2)).toEqual(['a-2', 'a-3']);
        expect(receiver.fixture.deliveredMessages.map((msg) => msg.id.msgId).filter((id) => id.startsWith('a-')))
            .toEqual(['a-1', 'a-2', 'a-3']);
    });

    it('runs one claim at a time when N = 1', async () => {
        const receiver = createReceiver('concurrency-1', 1);
        const [first, second] = [toVolatile('u-1'), toVolatile('u-2')];
        await admitHeldBack(receiver, [first, second]);

        const run = runRounds(receiver);
        await vi.waitFor(() => expect(receiver.entered).toEqual(['u-1']));
        await settleTurns();
        expect(receiver.entered).toEqual(['u-1']);

        receiver.release('u-1');
        await run;
        await runRounds(receiver);
        expect(receiver.entered).toEqual(['u-1', 'u-2']);
        expect(receiver.fixture.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['u-1', 'u-2']);
    });
});

interface Receiver {
    readonly fixture: InboundTestRuntime;
    readonly volatileStores: ALVolatileInboundRuntimeStores;
    /** The messages whose dispatch has started, in start order. */
    readonly entered: readonly string[];
    readonly setDispatchable: () => void;
    readonly release: (msgId: string) => void;
}

/** Every dispatch is held at its gate until released, except the ones `release` already freed. */
function createReceiver(namespace: string, unorderedClaimConcurrency: number): Receiver {
    const entered: string[] = [];
    const releases = new Map<string, PromiseWithResolvers<void>>();
    const toRelease = (msgId: string) => {
        const existing = releases.get(msgId);
        if (existing !== undefined) {
            return existing;
        }
        const created = Promise.withResolvers<void>();
        releases.set(msgId, created);
        return created;
    };
    const heldIds = new Set(['u-1', 'a-1']);
    let dispatchable = false;
    const volatileStores: ALVolatileInboundRuntimeStores = {
        ...createVolatileALInboundRuntimeStores({ namespace: `${namespace}:volatile` }, undefined),
        unorderedClaimConcurrency
    };
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({ namespace, storage: 'memory' }),
        volatileStores,
        effectWorkerId: `al-inbound:${namespace}`,
        canDispatchMessage: () => dispatchable,
        gateDispatch: async (msg) => {
            entered.push(msg.id.msgId);
            if (heldIds.has(msg.id.msgId)) {
                await toRelease(msg.id.msgId).promise;
            }
        }
    });
    // Registered after the runtime's own disposal, so the held dispatches are freed before it is awaited.
    onTestFinished(() => releases.forEach((release) => release.resolve()));
    return {
        fixture,
        volatileStores,
        entered,
        setDispatchable: () => {
            dispatchable = true;
        },
        release: (msgId) => toRelease(msgId).resolve()
    };
}

/** Admits every message while none may be dispatched, so the next batch selects them together. */
async function admitHeldBack(receiver: Receiver, msgs: readonly ALMessage[]): Promise<void> {
    for (const msg of msgs) {
        expect((await receiver.fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE)).right?.kind).toBe('admitted');
    }
    await settleTurns();
    receiver.setDispatchable();
}

/** Engine rounds: a round starts a batch and does not wait for its held claims. */
async function runRounds(receiver: Receiver): Promise<void> {
    for (let round = 0; round < 10; round += 1) {
        await receiver.fixture.queueEngine.runOnce();
        await yieldToStorage();
    }
}

async function settleTurns(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) {
        await yieldToStorage();
    }
}

function toVolatile(msgId: string, seq?: number): ALMessage {
    const message = createInboundTestMessage({ msgId, seq, durability: 'volatile' });
    return seq === undefined ? message : { ...message, ordering: { orderingKey: 'track-a', seq } };
}
