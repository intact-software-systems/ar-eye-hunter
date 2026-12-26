import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { decodeALOutboundWorkEntry, toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { RtcOwnLateChildren } from '@shared/multicast/dispatch-plan/rtc-own-late-children.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createOriginSnapshot, createRtcOriginOverlayFixture, ORIGIN_ROOM, useFakeClock, type RtcOriginOverlayFixture } from '../rtc-origin-overlay-fixture.ts';

const MESSAGE_LIFETIME_MS = 120_000;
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
            ttlMs: MESSAGE_LIFETIME_MS,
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

/** A page that runs the session's stored work alone, unless `runsAlone` is false, and counts its reads of `storedSends`. */
function createOwnLateChildren(storedSends: StoredSends = createStores().admissionStore, runsAlone = true) {
    let storedReadCount = 0;
    const children = new RtcOwnLateChildren({
        selfPeerId: 'a',
        clock: { nowMs: Date.now },
        ownsStoredWorkAlone: () => runsAlone,
        readStoredSends: async () => {
            storedReadCount += 1;
            return storedSends;
        }
    });
    return { children, readStoredCount: () => storedReadCount };
}

function readChildPeerId(row: ResourceEntry, namespace: string, message: ALMessage): string | undefined {
    const { payload } = decodeALOutboundWorkEntry(row, namespace, { decodePrepared: decodeALOutboundTransportMessage, message });
    return payload.kind === 'send-prepared' ? payload.prepared.forwarding?.nextHopPeerIds?.[0] : undefined;
}

/** The stored rows of one `hop` message whose copy to `b` left while `d` was closed, `d`'s being queued. */
async function createStoredSends(message: ALMessage): Promise<{
    readonly page: RtcOriginOverlayFixture;
    readonly stored: StoredSends;
    withoutRowOf(peerId: string): StoredSends;
}> {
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
        page,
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

const SENT = { status: 'sent', submissionAttempted: true } as const;

describe('the late children of a page\'s own message', () => {
    useFakeClock();

    it('are known to the page that admitted the message without a read of its stored sends', async () => {
        const message = createMessage();
        const { children, readStoredCount } = createOwnLateChildren();
        children.acceptAdmission({ message, verdict: ADMITTED, trackedReceiptAlgo: 'hop' });

        expect(await children.readPeerIds(message)).toEqual([]);
        children.record(message, ['d']);
        expect(await children.readPeerIds(message)).toEqual(['d']);
        expect(readStoredCount()).toBe(0);
    });

    it.each([
        { title: 'no copy has left', layouts: [], expected: ['c'] },
        { title: 'every copy left over a layout without it', layouts: [['b', 'c']], expected: ['c'] },
        { title: 'a copy left while this session served it', layouts: [['b', 'd'], ['b', 'c']], expected: ['c', 'd'] },
        { title: 'a copy left with no layout to read', layouts: [undefined, ['b', 'c']], expected: ['c', 'd'] }
    ])('are expected outside the layout in force only where a hop may not serve them: $title', async ({ layouts, expected }) => {
        const message = createMessage();
        const { children } = createOwnLateChildren();
        children.acceptAdmission({ message, verdict: ADMITTED, trackedReceiptAlgo: 'hop' });
        children.record(message, ['c', 'd']);
        for (const layout of layouts) {
            await children.submit(message, layout, async () => SENT);
        }

        expect(await children.readExpectedPeerIds(message, ['b', 'c'])).toEqual(expected);
    });

    it('are expected outside the layout in force on another page until it knows of every copy that left', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const { children } = createOwnLateChildren(stored);

        expect(await children.readExpectedPeerIds(message, ['b'])).toEqual(['d']);
        await children.submit(message, ['b'], async () => ({ status: 'not-ready', submissionAttempted: false }));
        expect(await children.readExpectedPeerIds(message, ['b'])).toEqual(['d']);
        await children.submit(message, ['b'], async () => ({ status: 'queued', settled: Promise.resolve(SENT) }));
        await vi.advanceTimersByTimeAsync(0);
        expect(await children.readExpectedPeerIds(message, ['b'])).toEqual([]);
    });

    it('are none for a message this session relays, without a read of its row', async () => {
        const message = createMessage();
        const { children, readStoredCount } = createOwnLateChildren();

        expect(await children.readPeerIds({ ...message, id: { ...message.id, senderId: 'other' } })).toEqual([]);
        expect(readStoredCount()).toBe(0);
    });

    it.each(['none', 'receiver'] as const satisfies readonly ALAckAlgo[])(
        'are not remembered at the admission of a message with a %s receipt, which counts no hops',
        async (trackedReceiptAlgo) => {
            const message = createMessage();
            const { children, readStoredCount } = createOwnLateChildren();
            children.acceptAdmission({ message, verdict: ADMITTED, trackedReceiptAlgo });

            await children.readPeerIds(message);
            expect(readStoredCount()).toBe(1);
        }
    );

    it('are asked of the stored sends of a message admitted to storage while another page runs the stored work, or may', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const { children } = createOwnLateChildren(stored, false);
        children.acceptAdmission({ message, verdict: ADMITTED, trackedReceiptAlgo: 'hop' });

        expect(await children.readPeerIds(message)).toEqual(['d']);
    });

    it('are known without a read to the page that keeps the message in memory, whoever runs the stored work', async () => {
        const message = createMessage();
        const { children, readStoredCount } = createOwnLateChildren(createStores().admissionStore, false);
        children.acceptAdmission({ message, verdict: { ...ADMITTED, durable: false }, trackedReceiptAlgo: 'hop' });
        children.record(message, ['d']);

        expect(await children.readPeerIds(message)).toEqual(['d']);
        expect(readStoredCount()).toBe(0);
    });

    it('are asked of the stored sends by a page that enqueued a message its session has stored already', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const { children } = createOwnLateChildren(stored);
        children.acceptAdmission({ message, verdict: { kind: 'duplicate' }, trackedReceiptAlgo: 'hop' });

        expect(await children.readPeerIds(message)).toEqual(['d']);
    });

    it('are all known when the copies to two of them were held one after the other', async () => {
        const message = createMessage();
        const { children } = createOwnLateChildren();
        children.acceptAdmission({ message, verdict: ADMITTED, trackedReceiptAlgo: 'hop' });
        children.record(message, ['d']);
        children.record(message, ['f']);

        expect(await children.readPeerIds(message)).toEqual(['d', 'f']);
    });

    it('are asked of the stored sends by a page that did not admit the message, also once one of its copies ran', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const { children } = createOwnLateChildren(stored);
        children.record(message, ['f']);

        expect(await children.readPeerIds(message)).toEqual(['f', 'd']);
    });

    it('do not include a neighbour whose stored send is gone, as nobody can read whether it was handed over', async () => {
        const message = createMessage();
        const { withoutRowOf } = await createStoredSends(message);

        expect(await createOwnLateChildren(withoutRowOf('b')).children.readPeerIds(message)).toEqual(['d']);
        expect(await createOwnLateChildren(withoutRowOf('d')).children.readPeerIds(message)).toEqual([]);
    });

    it('include one whose waiting copy left once its channel opened', async () => {
        const message = createMessage();
        const { stored, page } = await createStoredSends(message);
        page.ready.peerIds = ['b', 'd'];
        await vi.advanceTimersByTimeAsync(1_000);
        expect(page.channels.d!.sent).toHaveLength(1);

        expect(await createOwnLateChildren(stored).children.readPeerIds(message)).toEqual(['d']);
    });

    // The channel to `b` was open when its copy was planned: only the time the copy left tells that it waited.
    it.each([{ leftAfterMs: 49, late: ['d'] }, { leftAfterMs: 50, late: ['b', 'd'] }])(
        'are $late once the copy planned to an open channel left $leftAfterMs ms later',
        async ({ leftAfterMs, late }) => {
            const message = createMessage();
            const plannedAtMs = Date.now();
            const { stored } = await createStoredSends(message);
            const { children } = createOwnLateChildren({
                namespace: stored.namespace,
                readRepairMessage: async (msgId, planner) => await stored.readRepairMessage(msgId, planner),
                readWork: async (key) => {
                    const row = await stored.readWork(key);
                    const endTs = Temporal.Instant.fromEpochMilliseconds(plannedAtMs + leftAfterMs);
                    return row?.status === EntityStatus.COMPLETED ? { ...row, dequeueAudit: { ...row.dequeueAudit, endTs } } : row;
                }
            });

            expect(await children.readPeerIds(message)).toEqual(late);
        }
    );

    it('do not include an open neighbour that was handed one copy and has a second one queued', async () => {
        const message = createMessage();
        const { stored } = await createStoredSends(message);
        const [toOpen] = (await stored.readRepairMessage(message.id.msgId, () => undefined)).storedMessage!.sendEffectIds;
        const { children } = createOwnLateChildren({
            namespace: stored.namespace,
            readWork: async (key) => {
                if (key.contextId !== 'second') {
                    return await stored.readWork(key);
                }
                return { ...(await stored.readWork(toALOutboundWorkKey(stored.namespace, toOpen!)))!, status: EntityStatus.RETRY };
            },
            readRepairMessage: async (msgId, planner) => {
                const read = await stored.readRepairMessage(msgId, planner);
                const sendEffectIds = [...read.storedMessage!.sendEffectIds, 'second'];
                return { ...read, storedMessage: { ...read.storedMessage!, sendEffectIds } };
            }
        });

        expect(await children.readPeerIds(message)).toEqual(['d']);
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

    it('stay known without a read until the message expires, also to a page that stood still meanwhile', async () => {
        const message = createMessage();
        const { children, readStoredCount } = createOwnLateChildren();
        children.acceptAdmission({ message, verdict: ADMITTED, trackedReceiptAlgo: 'hop' });
        children.record(message, ['d']);

        vi.setSystemTime(Date.now() + MESSAGE_LIFETIME_MS - 1);
        expect(await children.readPeerIds(message)).toEqual(['d']);
        expect(readStoredCount()).toBe(0);
        vi.setSystemTime(Date.now() + 1);
        expect(await children.readPeerIds(message)).toEqual([]);
        expect(readStoredCount()).toBe(1);
    });
});
