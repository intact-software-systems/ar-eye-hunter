import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { DEFAULT_AL_QOS_CAPABILITIES, type ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { decodeALOutboundWorkEntry } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { RtcOwnLateChildren } from '@shared/multicast/dispatch-plan/rtc-own-late-children.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createOriginSnapshot, createRtcOriginOverlayFixture, ORIGIN_ROOM, useFakeClock } from '../rtc-origin-overlay-fixture.ts';

const LONGEST_WINDOW_MS = DEFAULT_AL_QOS_CAPABILITIES.maxAckTimeoutMs;
const ADMITTED = { kind: 'admitted', durable: true, queuedAttempts: 1 } as const;

type StoredSends = Pick<ALOutboundAdmissionStore<ALOutboundTransportMessage>, 'namespace' | 'readRepairMessage' | 'readWork'>;

function createMessage(): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: 'message', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: {},
        options: {
            reliability: 'at-least-once',
            ack: 'none',
            ttlMs: 60_000,
            qos: { durability: { algo: 'local-outbox' }, ack: { algo: 'hop' } }
        }
    });
}

function createStores(): ALOutboundRuntimeStores<ALOutboundTransportMessage> {
    return createDefaultInMemoryALOutboundRuntimeStores({
        nowMs: Date.now,
        canonicalScope: 'browser-session:a',
        decodePrepared: decodeALOutboundTransportMessage
    });
}

/** A page whose only knowledge is its memory and `storedSends`, whose reads of a message it counts. */
function createOwnLateChildren(storedSends: StoredSends = createStores().admissionStore) {
    let storedReadCount = 0;
    const children = new RtcOwnLateChildren({
        timers: { nowMs: Date.now },
        storedSends: {
            namespace: storedSends.namespace,
            readRepairMessage: async (msgId, planner) => {
                storedReadCount += 1;
                return await storedSends.readRepairMessage(msgId, planner);
            },
            readWork: async (key) => await storedSends.readWork(key)
        }
    });
    return { children, readStoredCount: () => storedReadCount };
}

function readChildPeerId(row: ResourceEntry, namespace: string, message: ALMessage): string | undefined {
    const { payload } = decodeALOutboundWorkEntry(row, namespace, { decodePrepared: decodeALOutboundTransportMessage, message });
    return payload.kind === 'send-prepared' ? payload.prepared.forwarding?.nextHopPeerIds?.[0] : undefined;
}

/** The stored rows of one `hop` message whose copy to `b` left while `d` was closed, `d`'s being queued. */
async function createStoredSends(message: ALMessage): Promise<{ readonly stored: StoredSends; withoutRowOf(peerId: string): StoredSends; }> {
    const stores = createStores();
    const page = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'd'], 4),
        nextHopPeerIds: ['b', 'd'],
        nextHopsBySessionId: { a: ['b', 'd'], b: ['a'], d: ['a'] },
        stores
    });
    page.ready.peerIds = ['b'];
    await page.manager.enqueueLegIfAbsent(message, 'hold');
    await vi.advanceTimersByTimeAsync(100);
    const stored = stores.admissionStore;
    return {
        stored,
        withoutRowOf: (peerId) => ({
            namespace: stored.namespace,
            readRepairMessage: async (msgId, planner) => await stored.readRepairMessage(msgId, planner),
            readWork: async (key) => {
                const row = await stored.readWork(key);
                return row !== undefined && readChildPeerId(row, stored.namespace, message) === peerId ? undefined : row;
            }
        })
    };
}

describe('the late children of a page\'s own message', () => {
    useFakeClock();

    it('are known to the page that admitted the message without a read of its stored sends', async () => {
        const message = createMessage();
        const { children, readStoredCount } = createOwnLateChildren();
        children.acceptAdmission(message.id.msgId, { verdict: ADMITTED, trackedReceiptAlgo: 'hop' });

        expect(await children.readPeerIds(message)).toEqual([]);
        children.record(message.id.msgId, ['d']);
        expect(await children.readPeerIds(message)).toEqual(['d']);
        expect(readStoredCount()).toBe(0);
    });

    it.each(['none', 'receiver'] as const satisfies readonly ALAckAlgo[])(
        'are not remembered at the admission of a message with a %s receipt, which counts no hops',
        async (trackedReceiptAlgo) => {
            const message = createMessage();
            const { children, readStoredCount } = createOwnLateChildren();
            children.acceptAdmission(message.id.msgId, { verdict: ADMITTED, trackedReceiptAlgo });

            await children.readPeerIds(message);
            expect(readStoredCount()).toBe(1);
        }
    );

    it('are asked of the stored sends by a page that did not admit the message, also once one of its copies ran', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const { children } = createOwnLateChildren(stored);
        children.record(message.id.msgId, ['f']);

        expect(await children.readPeerIds(message)).toEqual(['f', 'd']);
    });

    it('do not include a neighbour whose stored send is gone, as nobody can read whether it was handed over', async () => {
        const message = createMessage();
        const { withoutRowOf } = await createStoredSends(message);

        expect(await createOwnLateChildren(withoutRowOf('b')).children.readPeerIds(message)).toEqual(['d']);
        expect(await createOwnLateChildren(withoutRowOf('d')).children.readPeerIds(message)).toEqual([]);
    });

    it('include an expected neighbour that no stored send goes to, as one past the bound', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const { children } = createOwnLateChildren({
            namespace: stored.namespace,
            readWork: async (key) => await stored.readWork(key),
            readRepairMessage: async (msgId, planner) => {
                const read = await stored.readRepairMessage(msgId, planner);
                return { ...read, pendingAck: { ...read.pendingAck!, expectedPeerIds: ['b', 'd', 'f'] } };
            }
        });

        expect(await children.readPeerIds(message)).toEqual(['d', 'f']);
    });

    it('stay known over every window of the longest receipt', async () => {
        const message = createMessage();
        const { children } = createOwnLateChildren();
        children.record(message.id.msgId, ['d']);
        for (let windowCount = 0; windowCount < 4; windowCount += 1) {
            await vi.advanceTimersByTimeAsync(LONGEST_WINDOW_MS);
            expect(await children.readPeerIds(message)).toEqual(['d']);
        }
    });
});
