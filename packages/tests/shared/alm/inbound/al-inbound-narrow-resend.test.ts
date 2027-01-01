import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage, toALMissingRecipientsMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toALNarrowResendMessage } from '@shared/al-contracts/narrow-resend/al-narrow-resend.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const RTC: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };
const WS: ALInboundMessageRuntime.Source = { kind: 'trusted-server' };

type Copy = 'original' | 'resend' | 'server';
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
        const delivered: ALMessage[] = [];
        const confirmed: string[] = [];
        let page = await openPage(stores);
        for (const copy of order) {
            await admit(page, copies, copy);
            await drain(page);
            if (reloads) {
                collect(page, delivered, confirmed);
                page = await openPage(stores);
            }
        }
        collect(page, delivered, confirmed);

        expect(backend).toBeDefined();
        expect(delivered.map(({ id }) => id)).toEqual([copies.original.id]);
        expect(confirmed.toSorted()).toEqual(order.map((copy) => copies[copy].id.msgId).toSorted());
    });

    it.each(
        ([['original', 'resend'], ['resend', 'original'], ['resend', 'server'], ['server', 'resend']] as const)
            .flatMap(([slow, quick]) => [1, 2, 3, 4, 5].map((reads) => ({ slow, quick, reads })))
    )('hands it on once when the $quick copy is stored after read $reads of the $slow one', async ({ slow, quick, reads }) => {
        const { backend, stores } = createStores('memory');
        const copies = createCopies();
        const page = await openPage(stores);
        const committed = vi.fn(async () => await admit(page, copies, quick));
        commitAfterRead(backend, reads, committed);

        await admit(page, copies, slow);
        await drain(page);
        await drain(page);

        const delivered: ALMessage[] = [];
        const confirmed: string[] = [];
        collect(page, delivered, confirmed);
        expect(committed).toHaveBeenCalledOnce();
        expect(delivered.map(({ id }) => id.msgId)).toEqual([copies.original.id.msgId]);
        expect(confirmed.toSorted()).toEqual([copies[slow].id.msgId, copies[quick].id.msgId].toSorted());
    });
});

interface Page {
    readonly overRtc: InboundTestRuntime;
    readonly overWs: InboundTestRuntime;
}

function createStores(storage: InboundTestStorage) {
    return createInboundTestBackendStores({
        namespace: `narrow-resend-${crypto.randomUUID()}`,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
}

async function openPage(stores: ReturnType<typeof createStores>['stores']): Promise<Page> {
    const overRtc = createInboundTestRuntime({ carrier: 'rtc', stores, effectWorkerId: 'al-inbound:resend-rtc' });
    const overWs = createInboundTestRuntime({ carrier: 'ws', stores, effectWorkerId: 'al-inbound:resend-ws' });
    await overRtc.runtime.ready();
    await overWs.runtime.ready();
    return { overRtc, overWs };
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

function collect({ overRtc, overWs }: Page, delivered: ALMessage[], confirmed: string[]): void {
    for (const fixture of [overRtc, overWs]) {
        delivered.push(...fixture.deliveredMessages);
        confirmed.push(
            ...fixture.controlSends.flat().map(parseALControlMessage)
                .flatMap((control) => control?.type === 'ack' ? [control.payload.ackedMsgId] : [])
        );
    }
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
