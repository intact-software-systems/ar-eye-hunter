import { describe, expect, it } from 'vitest';

import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { AL_INBOUND_WORK_PAGE_SIZE } from '@shared/alm/inbound/read-al-inbound-work-selection.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';

import {
    connect,
    createBridgeBus,
    createClusterInstance,
    createReceiptClusterState,
    createReceiptInstanceStores,
    RECEIPT_SERVER_PEER_ID,
    roomMessage
} from './ws-queue-box-server-receipt-fixture.ts';

const SENDERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const ROUNDS = 24;
/** Four fewer than come in each round, so a backlog grows. */
const DELIVERIES_A_ROUND = 8;

describe('The order in which a WS server delivers a backlog of room messages from its memory store', () => {
    it('delivers every message', async () => {
        const { admitted, delivered } = await deliverGrowingBacklog();
        expect(delivered.toSorted()).toEqual(admitted.toSorted());
    }, 30_000);

    // Fails on purpose: the store pages its rows in key order, and a key begins with the sender's session id. So the
    // senders whose ids sort last wait while newer messages of the others pass. Drop `.fails` with the repair. The case
    // above keeps a broken fixture from passing for the fault.
    it.fails('passes no message by more newer ones than two pages hold', async () => {
        const { admitted, delivered } = await deliverGrowingBacklog();
        const passedBy = admitted.map((msgId, index) =>
            admitted.slice(index + 1).filter((newer) => delivered.indexOf(newer) < delivered.indexOf(msgId)).length
        );
        expect(Math.max(...passedBy)).toBeLessThanOrEqual(2 * AL_INBOUND_WORK_PAGE_SIZE);
    }, 30_000);
});

/** The ids in the order the server took them in, and in the order it handed them on. */
async function deliverGrowingBacklog(): Promise<Readonly<Record<'admitted' | 'delivered', readonly string[]>>> {
    const admitted: string[] = [];
    const delivered: string[] = [];
    const turns = createTurns();
    const { service, engine } = await createMemoryInstance();
    service.onAnyInboxMessageDo('router', {
        onMessage: async (message) => {
            await turns.take();
            delivered.push(message.id.msgId);
        }
    });
    engine.start();
    for (let round = 0; round < ROUNDS; round += 1) {
        for (const originPeerId of SENDERS) {
            const msgId = `${round}-${originPeerId}`;
            await service.acceptIncomingMessage(
                roomMessage({ msgId, originPeerId, nowMs: Date.now(), lifetimeMs: 600_000 }),
                originPeerId
            );
            admitted.push(msgId);
        }
        turns.give(DELIVERIES_A_ROUND);
        await expect.poll(() => delivered.length, { interval: 2 }).toBe((round + 1) * DELIVERIES_A_ROUND);
    }
    turns.give(admitted.length);
    await expect.poll(() => delivered.length, { timeout: 10_000 }).toBe(admitted.length);
    return { admitted, delivered };
}

async function createMemoryInstance(): ReturnType<typeof createClusterInstance> {
    const instance = await createClusterInstance({
        name: RECEIPT_SERVER_PEER_ID,
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({
            decodePrepared: decodeWsQueueBoxServerPreparedMessage
        }),
        ...createReceiptInstanceStores(createReceiptClusterState(Date.now), Date.now),
        inboundVolatileStores: undefined,
        receiptObserver: undefined,
        roomView: { inSync: true },
        bus: createBridgeBus(),
        publisherId: 'inbound-order',
        engine: new InboxOutboxEngine(),
        roomPeerIds: SENDERS,
        routedAudience: undefined,
        capturedRecipientEligibilityFilters: undefined,
        joinsCluster: false
    });
    for (const peerId of SENDERS) {
        await connect(instance, peerId);
    }
    return instance;
}

interface Turns {
    give(count: number): void;
    take(): Promise<void>;
}

/** Lets the consumer deliver only as many messages as it was given turns. */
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
