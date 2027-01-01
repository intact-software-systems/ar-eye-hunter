import 'fake-indexeddb/auto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage, toALMissingRecipientsMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';
import { toALNarrowResendMessage } from '@shared/al-contracts/narrow-resend/al-narrow-resend.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { toRtcPublicationHandlingPlan } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const RTC: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };
const WS: ALInboundMessageRuntime.Source = { kind: 'trusted-server' };

const STORAGES = [{ storage: 'memory' }, { storage: 'indexeddb' }] as const;

type Copy = 'original' | 'resend' | 'secondResend' | 'server';
type Backend = ReturnType<typeof createInboundTestBackendStores>['backend'];

describe('a recipient that a message reaches as its first copy, its narrow resend and the server\'s copy', () => {
    const orders: readonly (readonly Copy[])[] = [
        ['original', 'resend', 'server'],
        ['resend', 'original', 'server'],
        ['resend', 'server', 'original'],
        ['server', 'resend', 'original']
    ];

    it.each(
        (['memory', 'indexeddb'] as const).flatMap((storage) => orders.flatMap((order) => [false, true].map((reloads) => ({ storage, order, reloads }))))
    )('hands it on once under its first id and confirms each copy: $order ($storage, reloads: $reloads)', async ({ storage, order, reloads }) => {
        const { backend, stores } = createStores(storage);
        const copies = createCopies();
        const before: Collected[] = [];
        let page = await openPage(stores);
        for (const copy of order) {
            await admit(page, copies, copy);
            await drain(page);
            if (reloads) {
                before.push(collect(page));
                page = await openPage(stores);
            }
        }
        const all = [...before, collect(page)];
        const delivered = all.flatMap((part) => part.delivered);
        const confirmed = all.flatMap((part) => part.confirmed);

        expect(backend).toBeDefined();
        expect(delivered.map(({ id }) => id)).toEqual([copies.original.id]);
        expect(confirmed.toSorted()).toEqual(order.map((copy) => copies[copy].id.msgId).toSorted());
    });

    it.each(
        [
            { before: undefined, slow: 'original', quick: 'resend', readCount: 5 },
            { before: undefined, slow: 'resend', quick: 'original', readCount: 5 },
            { before: undefined, slow: 'resend', quick: 'server', readCount: 5 },
            { before: undefined, slow: 'server', quick: 'resend', readCount: 5 },
            { before: 'original', slow: 'resend', quick: 'secondResend', readCount: 8 },
            { before: 'resend', slow: 'original', quick: 'server', readCount: 7 },
            // The first copy is taken in and not handed on, so the record that the slow copy reads last moves.
            { before: 'original', notSubscribedBefore: true, slow: 'resend', quick: 'secondResend', readCount: 8 }
        ] as const
    )('hands it on once whichever read of the $slow copy the $quick one is stored after: $before before', async ({ readCount, ...crossing }) => {
        // All in one millisecond, so that a row that is written again is not told by its expiry.
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        let crossedReads = 0;
        while (await isHandedOnceWhenCrossed(crossing, crossedReads + 1)) {
            crossedReads += 1;
        }
        expect(crossedReads).toBe(readCount);
    });
});

interface Crossing {
    readonly before: Copy | undefined;
    readonly notSubscribedBefore?: true;
    readonly slow: Copy;
    readonly quick: Copy;
}

/** False when the slow copy makes fewer reads than `reads`, so that nothing crossed it. */
async function isHandedOnceWhenCrossed({ before, notSubscribedBefore, slow, quick }: Crossing, reads: number): Promise<boolean> {
    const { backend, stores } = createStores('memory');
    const copies = createCopies();
    const earlier = await openPage(stores, notSubscribedBefore && toNotSubscribedPlan);
    if (before !== undefined) {
        await admit(earlier, copies, before);
        await drain(earlier);
    }
    const page = await openPage(stores);
    const committed = vi.fn(async () => await admit(page, copies, quick));
    commitAfterRead(backend, reads, committed);
    await admit(page, copies, slow);
    await drain(page);
    await drain(page);

    const [first, rest] = [collect(earlier), collect(page)];
    if (committed.mock.calls.length === 0) {
        return false;
    }
    expect([...first.delivered, ...rest.delivered].map(({ id }) => id.msgId), `after read ${reads}`).toEqual([copies.original.id.msgId]);
    expect(rest.confirmed.toSorted(), `after read ${reads}`).toEqual([copies[slow].id.msgId, copies[quick].id.msgId].toSorted());
    return true;
}

describe('a resend or a copy of a message whose id this peer has seen', () => {
    it.each(STORAGES)('hands on a resend whose first copy it took in without handing it on ($storage)', async ({ storage }) => {
        const { stores } = createStores(storage);
        const copies = createCopies();
        const answered = await openPage(stores, toNotSubscribedPlan);
        await admit(answered, copies, 'original');
        await drain(answered);
        const page = await openPage(stores);
        await admit(page, copies, 'resend');
        await drain(page);

        expect(collect(answered).delivered).toEqual([]);
        const { delivered, confirmed } = collect(page);
        expect(delivered.map(({ id }) => id)).toEqual([copies.original.id]);
        expect(confirmed).toEqual([copies.resend.id.msgId]);
    });

    it.each(STORAGES)('confirms no message of another sender under the same id, which it does not hand on ($storage)', async ({ storage }) => {
        const { stores } = createStores(storage);
        const original = { ...createCopies().original, id: { ...createCopies().original.id, msgId: 'order-1' } };
        const ofAnother = { ...original, id: { ...original.id, senderId: 'another' } };
        const page = await openPage(stores);
        await page.overRtc.runtime.admitIncomingMessage(original, RTC);
        await drain(page);
        await page.overRtc.runtime.admitIncomingMessage(ofAnother, RTC);
        await drain(page);

        const { delivered, confirmed } = collect(page);
        expect(delivered.map(({ id }) => id)).toEqual([original.id]);
        expect(confirmed).toEqual(['order-1']);
    });
});

interface Page {
    readonly overRtc: InboundTestRuntime;
    readonly overWs: InboundTestRuntime;
}

interface Collected {
    readonly delivered: readonly ALMessage[];
    readonly confirmed: readonly string[];
}

function createStores(storage: InboundTestStorage) {
    return createInboundTestBackendStores({
        namespace: `narrow-resend-${crypto.randomUUID()}`,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
}

/** Absent, `plan` leaves the policy's own plan. */
async function openPage(stores: ReturnType<typeof createStores>['stores'], plan?: CreateInboundTestRuntimeInput['plan']): Promise<Page> {
    const overRtc = createInboundTestRuntime({ carrier: 'rtc', stores, effectWorkerId: 'al-inbound:resend-rtc', plan });
    const overWs = createInboundTestRuntime({ carrier: 'ws', stores, effectWorkerId: 'al-inbound:resend-ws', plan });
    await overRtc.runtime.ready();
    await overWs.runtime.ready();
    return { overRtc, overWs };
}

function toNotSubscribedPlan(plan: ALMessageHandlingPlan): ALMessageHandlingPlan {
    return toRtcPublicationHandlingPlan(plan, Either.ofRight({ delivery: 'forward-not-subscribed' }), INBOUND_TEST_SENDER_PEER_ID);
}

function createCopies(): Readonly<Record<Copy, ALMessage>> {
    const original = toALFrozenMulticastMessage(
        newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'room.chat', resourceId: 'resent', contextId: 'room' },
            groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' },
            typeId: 'chat.message.v1',
            resource: { text: 'resent' },
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 30_000, durability: 'local-inbox' }
        }),
        { recipientPeerIds: ['confirmed', INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 4 }
    );
    return {
        original,
        resend: toALNarrowResendMessage(original, [INBOUND_TEST_SELF_PEER_ID]),
        secondResend: toALNarrowResendMessage(original, [INBOUND_TEST_SELF_PEER_ID]),
        server: toALMissingRecipientsMessage(original, ['confirmed'])
    };
}

async function admit({ overRtc, overWs }: Page, copies: Readonly<Record<Copy, ALMessage>>, copy: Copy): Promise<void> {
    const admitted = copy === 'server'
        ? await overWs.runtime.admitIncomingMessage(copies[copy], WS)
        : await overRtc.runtime.admitIncomingMessage(copies[copy], RTC);
    expect(['admitted', 'duplicate', 'pending-admission']).toContain(admitted.right?.kind);
}

async function drain({ overRtc, overWs }: Page): Promise<void> {
    await runInboundWorkDueNow(overRtc);
    await runInboundWorkDueNow(overWs);
}

function collect({ overRtc, overWs }: Page): Collected {
    return {
        delivered: [overRtc, overWs].flatMap(({ deliveredMessages }) => deliveredMessages),
        confirmed: [overRtc, overWs].flatMap(({ controlSends }) => controlSends.flat()).map(parseALControlMessage)
            .flatMap((control) => control?.type === 'ack' && control.payload.status === 'delivered' ? [control.payload.ackedMsgId] : [])
    };
}

/** Runs `commit` once, after row read `readCount` of the backend's next read session. */
function commitAfterRead(backend: Backend, readCount: number, commit: () => Promise<void>): void {
    const readWithin = backend.readWithin.bind(backend);
    let reads = 0;
    vi.spyOn(backend, 'readWithin').mockImplementationOnce((read) =>
        readWithin((session) =>
            read({
                read: async (key, decode) => {
                    const value = await session.read(key, decode);
                    reads += 1;
                    if (reads === readCount) {
                        await commit();
                    }
                    return value;
                },
                list: (prefix, decode) => session.list(prefix, decode),
                readWork: (key) => session.readWork(key)
            })
        )
    );
}
