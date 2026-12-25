import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '../../setup-browser-indexeddb.ts';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    createCheckpointALOutboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory
} from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';

import { GLOBAL_CHECKPOINT_TIMERS, TEST_CHECKPOINT_SETTINGS } from '../../shared/alm/checkpoint/al-checkpoint-test-support.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { createResumedFixture, type ResumedFixture } from './browser-message-resumed-hand-over-fixture.ts';

/** This page `a` with its neighbours `b`, whose channel is open, and `c`, whose channel is still opening. */
const TREE = { a: ['b', 'c'], b: ['a'], c: ['a'] };
/** Past three holds of a copy to a closed channel, after which the browser hands its message to WS. */
const HANDED_OVER_MS = 12_500;
/** Past the end of every receipt's retries. */
const RECEIPT_ENDED_MS = 22_500;

function createRoomSend(name: string, durability: 'volatile' | 'local-checkpoint' | 'local-outbox', ack: 'none' | 'hop' = 'none'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: {
            reliability: ack === 'none' ? 'best-effort' : 'at-least-once',
            ack: 'none',
            ttlMs: ack === 'none' ? 30_000 : 60_000,
            qos: { durability: { algo: durability }, ...(ack === 'none' ? {} : { ack: { algo: ack } }) }
        }
    });
}

/** Lets the timers of `durationMs` run, and between them the work of the storage, which no fake timer drives. */
async function advance(durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += 100) {
        await vi.advanceTimersByTimeAsync(100);
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}

/** Advances, and tells the resumed sends every settlement of the page after each step, as its delivery feed does. */
async function advanceSettling(page: RtcOriginOverlayFixture, resumed: ResumedFixture, durationMs: number): Promise<void> {
    let settledCount = 0;
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += 100) {
        const settlements = page.settlements.slice(settledCount);
        settledCount += settlements.length;
        settlements.forEach((settlement) => resumed.settle(settlement));
        await advance(100);
    }
}

/** The page's rows, which the page a reload opens reads again. */
interface PageRows {
    readonly dbName: string;
    readonly backend: ReturnType<typeof createVolatileALOutboundMemory>['backend'];
}

function createPageRows(): PageRows {
    const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
    return { dbName: `resumed-late-neighbour-${crypto.randomUUID()}`, backend };
}

function openPage({ dbName, backend }: PageRows): RtcOriginOverlayFixture {
    const page = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(Object.keys(TREE), 4),
        nextHopPeerIds: TREE.a,
        nextHopsBySessionId: TREE,
        stores: createDefaultInMemoryALOutboundRuntimeStores({
            nowMs: Date.now,
            canonicalScope: 'browser-session:a',
            decodePrepared: decodeALOutboundTransportMessage,
            outboundBackend: backend
        }),
        checkpointStores: createCheckpointALOutboundRuntimeStores({
            dbName,
            namespace: 'resumed-late-neighbour',
            decodePrepared: decodeALOutboundTransportMessage,
            ownership: ALWAYS_OWNED_AL_DURABLE_WORK,
            ...TEST_CHECKPOINT_SETTINGS,
            timers: GLOBAL_CHECKPOINT_TIMERS
        })
    });
    page.ready.peerIds = ['b'];
    return page;
}

function useStorageClock(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });
}

describe('a stored send without a receipt that a reload resumed while a neighbour\'s channel is closed', () => {
    useStorageClock();

    it.each(['local-checkpoint', 'local-outbox'] as const)('holds up no later send to that neighbour once WS took it (%s)', async (durability) => {
        const rows = createPageRows();
        const before = openPage(rows);
        await before.manager.enqueueLegIfAbsent(createRoomSend('resumed', durability), 'hand-over');
        await advance(500);
        await before.manager.dispose();

        const after = openPage(rows);
        const resumed: ResumedFixture = createResumedFixture({
            watchResumedFallbacks: async (watch) => await after.manager.watchResumedFallbacks(watch),
            handOverOutbox: async (msgId) => await after.manager.handOver(msgId)
        });
        await resumed.dispatch.watchResumedLegs(resumed.context);
        await advanceSettling(after, resumed, HANDED_OVER_MS);
        after.ready.peerIds = ['b', 'c'];
        await after.manager.enqueueLegIfAbsent(createRoomSend('later', 'volatile'), 'hand-over');
        await advance(200);

        expect(resumed.handedOver).toHaveLength(1);
        expect(after.channels.c!.sent.map((message) => message.route.resourceId)).toEqual(['later']);
    });
});

describe('a stored hop send with a WS fallback whose neighbour closed after its planning, once the page reloaded', () => {
    useStorageClock();

    // A page that still watches the send hands it over itself at the third run of its copy over a closed channel.
    it.each(
        [
            { durability: 'local-checkpoint', closedMs: 20 },
            { durability: 'local-checkpoint', closedMs: 100 },
            { durability: 'local-outbox', closedMs: 20 },
            { durability: 'local-outbox', closedMs: 100 }
        ] as const
    )(
        'is not confirmed without that neighbour and hands over to WS ($durability, closed for $closedMs ms)',
        async ({ durability, closedMs }) => {
            const rows = createPageRows();
            const before = openPage(rows);
            before.ready.peerIds = ['b', 'c'];
            const message = createRoomSend('resumed', durability, 'hop');
            await before.manager.enqueueLegIfAbsent(message, 'hand-over');
            before.ready.peerIds = ['b'];
            await vi.advanceTimersByTimeAsync(closedMs);
            expect(before.channels.c!.sent).toHaveLength(0);
            before.ready.peerIds = ['b', 'c'];
            await advance(1_500);
            expect(before.channels.c!.sent).toHaveLength(1);
            await before.manager.dispose();

            const after = openPage(rows);
            const resumed: ResumedFixture = createResumedFixture({
                watchResumedFallbacks: async (watch) => await after.manager.watchResumedFallbacks(watch),
                handOverOutbox: async (msgId) => await after.manager.handOver(msgId)
            });
            await resumed.dispatch.watchResumedLegs(resumed.context);
            after.ready.peerIds = ['b', 'c'];
            await acknowledgeAtOrigin(after.manager, {
                msgId: message.id.msgId,
                fromPeerId: 'b',
                logicalRecipientPeerId: 'b',
                status: 'accepted',
                key: ROOM_PUBLICATION_CRYPTO
            });
            await advanceSettling(after, resumed, RECEIPT_ENDED_MS);
            const ends = after.settlements.flatMap((settled) =>
                settled.kind === 'receipt-exhausted' || settled.kind === 'acknowledgement' && settled.complete ? [settled.kind] : []
            );

            expect({ ends, handedOver: resumed.handedOver }).toEqual({ ends: ['receipt-exhausted'], handedOver: [message.id.msgId] });
        }
    );
});
