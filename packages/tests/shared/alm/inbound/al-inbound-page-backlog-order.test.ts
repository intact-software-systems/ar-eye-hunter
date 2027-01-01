import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { AL_INBOUND_WORK_PAGE_SIZE } from '@shared/alm/inbound/read-al-inbound-work-selection.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const SENDERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const ROUNDS = 24;
/** Each message is two pieces of work: hand it to the application, and pass it on. So 24 come in each round. */
const WORK_A_ROUND = 16;

type Work = 'handed-to-app' | 'passed-on';

interface Backlog {
    readonly admitted: readonly string[];
    /** The ids of each kind of work in the order it was done. */
    readonly done: Readonly<Record<Work, readonly string[]>>;
}

/**
 * A page that hands messages to its application and passes them on to a neighbour over RTC, slower than they come in.
 * The cases marked `.fails` fail on purpose: both of a page's stores page their rows in key order, and a key begins with
 * the kind of work and then the sender. Drop `.fails` with the repair.
 */
describe.each<InboundTestStorage>(['memory', 'indexeddb'])('A page with a backlog in %s', (storage) => {
    it('does all its work in the end', async () => {
        const { admitted, done } = await workOffGrowingBacklog(storage);
        expect(done['handed-to-app'].toSorted()).toEqual(admitted.toSorted());
        expect(done['passed-on'].toSorted()).toEqual(admitted.toSorted());
    }, 30_000);

    it.fails.each<Work>(['handed-to-app', 'passed-on'])(
        'lets no message be %s behind more newer ones than two pages hold',
        async (work) => {
            const { admitted, done } = await workOffGrowingBacklog(storage);
            const places = new Map(done[work].map((msgId, index) => [msgId, index]));
            const passedBy = admitted.map((msgId, index) => admitted.slice(index + 1).filter((newer) => places.get(newer)! < places.get(msgId)!).length);
            expect(Math.max(...passedBy)).toBeLessThanOrEqual(2 * AL_INBOUND_WORK_PAGE_SIZE);
        },
        30_000
    );
});

async function workOffGrowingBacklog(storage: InboundTestStorage): Promise<Backlog> {
    const admitted: string[] = [];
    const done: Record<Work, string[]> = { 'handed-to-app': [], 'passed-on': [] };
    const turns = createTurns();
    const doWork = async (work: Work, msgId: string) => {
        await turns.take();
        done[work].push(msgId);
    };
    const namespace = `page-backlog-order-${storage}`;
    const { runtime, queueEngine } = createInboundTestRuntime({
        stores: createInboundTestStores({
            namespace,
            storage,
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        volatileStores: storage === 'memory'
            ? createVolatileALInboundRuntimeStores({ namespace }, undefined)
            : undefined,
        carrier: 'rtc',
        effectWorkerId: 'page-backlog-order',
        plan: (plan) => ({ ...plan, forwarding: { ...plan.forwarding, enabled: true, nextHopPeerIds: ['child'] } }),
        gateDispatch: async ({ id }) => await doWork('handed-to-app', id.msgId),
        forwardMessage: async ({ msg }) => await doWork('passed-on', msg.id.msgId)
    });
    const countDone = () => done['handed-to-app'].length + done['passed-on'].length;
    await runtime.ready();
    queueEngine.start();
    try {
        for (let round = 0; round < ROUNDS; round += 1) {
            for (const senderId of SENDERS) {
                const msgId = `${round}-${senderId}`;
                await runtime.admitIncomingMessage(
                    createInboundTestMessage({
                        msgId,
                        senderId,
                        ttlMs: 600_000,
                        ...(storage === 'indexeddb' && { durability: 'local-inbox' })
                    }),
                    { kind: 'rtc-peer', peerId: senderId }
                );
                admitted.push(msgId);
            }
            turns.give(WORK_A_ROUND);
            await expect.poll(countDone, { timeout: 5_000, interval: 2 }).toBe((round + 1) * WORK_A_ROUND);
        }
        turns.give(2 * admitted.length);
        await expect.poll(countDone, { timeout: 10_000 }).toBe(2 * admitted.length);
    }
    finally {
        await runtime.dispose();
        await queueEngine.stop();
    }
    return { admitted, done };
}

interface Turns {
    give(count: number): void;
    take(): Promise<void>;
}

/** Lets the page do only as many pieces of work as it was given turns. */
function createTurns(): Turns {
    let free = 0;
    const waiting: (() => void)[] = [];
    return {
        give: (count) => {
            free += count;
            while (free > 0 && waiting.length > 0) {
                free -= 1;
                waiting.shift()!();
            }
        },
        take: async () => {
            if (free > 0) {
                free -= 1;
                return;
            }
            await new Promise<void>((resolve) => waiting.push(resolve));
        }
    };
}
