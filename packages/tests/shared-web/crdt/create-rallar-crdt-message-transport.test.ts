import { sendRallarCrdtSyncRequest, type RallarCrdtMessageTransport } from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { createRallarCrdtMessageTransport } from '@shared-web/browser/crdt/create-rallar-crdt-message-transport.ts';
import type { RallarMessage, RallarMessageListener } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { ALDeliveryFailure } from '@shared/alm/delivery/al-delivery-failure.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { RallarCrdtSyncRequestEnvelope } from '@shared/crdt/crdt-types.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMessageDelivery, type MessageDeliveryFixture } from '../messages/test-message-delivery.ts';

const payload = { operations: ['one'] };
const SYNC_REQUEST: RallarCrdtSyncRequestEnvelope = {
    protocolVersion: 1,
    document: {
        scope: 'room',
        applicationId: 'app',
        workspaceId: 'workspace',
        roomRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        documentType: 'checklist',
        documentId: 'main'
    },
    requestId: 'request',
    replicaId: 'replica',
    createdAtEpochMs: 1,
    knownUpdateIds: []
};
const sendInput = { topicId: 'crdt', typeId: 'update', payload };

function createTransport(delivery: MessageDeliveryFixture): RallarCrdtMessageTransport {
    const messages: RallarMessagesOperations = {
        ws: { send: async () => delivery.handle, onMessage: () => () => {} },
        rtc: { send: async () => delivery.handle, onMessage: () => () => {} },
        channel: () => {
            throw new Error('Not a typed channel test');
        },
        room: () => {
            throw new Error('Not a room test');
        },
        onOrderingTrackBreak: () => () => undefined,
        readUsage: () => {
            throw new Error('Not a ledger test');
        },
        readLinkEstimateDiagnostics: () => {
            throw new Error('Not a link estimate test');
        }
    };
    return createRallarCrdtMessageTransport(messages);
}

describe('built-in CRDT message admission', () => {
    afterEach(() => vi.useRealTimers());

    it.each(['ws', 'rtc'] as const)('preserves %s typed payload and releases the receive subscription', async (carrier) => {
        const delivery = createMessageDelivery(carrier, undefined);
        const unsubscribe = vi.fn();
        const onMessage = vi.fn<RallarMessagesOperations['ws']['onMessage']>(() => unsubscribe);
        const messages: RallarMessagesOperations = {
            ws: { send: async () => delivery.handle, onMessage },
            rtc: { send: async () => delivery.handle, onMessage },
            channel: () => {
                throw new Error('Not a channel test');
            },
            room: () => {
                throw new Error('Not a room test');
            },
            onOrderingTrackBreak: () => () => undefined,
            readUsage: () => {
                throw new Error('Not a ledger test');
            },
            readLinkEstimateDiagnostics: () => {
                throw new Error('Not a link estimate test');
            }
        };
        const received: Array<typeof payload> = [];
        const stop = createRallarCrdtMessageTransport(messages)[carrier]!.onMessage<typeof payload>(
            { topicId: 'crdt', typeId: 'update' },
            (message) => {
                received.push(message.payload);
            }
        );
        const listener = onMessage.mock.calls[0][1] as RallarMessageListener<typeof payload>;
        const message: RallarMessage<typeof payload> = {
            transport: carrier,
            typeId: 'update',
            topicId: 'crdt',
            senderId: 'peer',
            traceId: 'trace-create-rallar-crdt-message-transport',
            receivedAtEpochMs: 1,
            contextId: 'room',
            resourceId: 'update',
            payload,
            raw: {
                id: { v: 4, msgId: 'update', senderId: 'peer', ts: 1, traceId: 'trace-create-rallar-crdt-message-transport' },
                route: { topicId: 'crdt', contextId: 'room', resourceId: 'update' },
                payload: { typeId: 'update', contentType: 'application/json', resource: JSON.stringify(payload) }
            },
            reply: vi.fn()
        };
        await listener(message);
        expect(received).toEqual([payload]);
        expect(received[0]).toBe(payload);
        expect(unsubscribe).not.toHaveBeenCalled();
        stop();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it.each(['ws', 'rtc'] as const)('waits for %s admission before reporting sent', async (carrier) => {
        const delivery = createMessageDelivery(carrier, undefined);
        const transport = createTransport(delivery);
        let completed = false;
        const sending = transport[carrier]!.send(sendInput).then((result) => {
            completed = true;
            return result;
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(completed).toBe(false);
        delivery.registry.record({
            kind: 'admission',
            carrier,
            msgId: delivery.handle.msgId,
            atMs: Date.now(),
            verdict: { kind: 'admitted', durable: true, queuedAttempts: 1 },
            trackedReceiptAlgo: delivery.handle.lifecycle().receiptAlgo,
            traceId: 'trace-create-rallar-crdt-message-transport'
        });
        expect(await sending).toEqual({ transport: carrier, status: 'sent', reason: undefined, failure: undefined });
    });

    it.each<{ verdict: ALDeliveryAdmissionVerdict; reason: string; failure: ALDeliveryFailure | undefined; }>([
        {
            verdict: { kind: 'refused', reason: 'unauthorized', detail: 'Access denied' },
            reason: 'Access denied',
            failure: { kind: 'refused', reason: 'unauthorized' }
        },
        {
            verdict: { kind: 'refused', reason: 'oversized', detail: 'Over the declared limit' },
            reason: 'Over the declared limit',
            failure: { kind: 'refused', reason: 'oversized' }
        },
        { verdict: { kind: 'failed', detail: 'Storage failed' }, reason: 'Storage failed', failure: { kind: 'admission-failed' } },
        { verdict: { kind: 'superseded', detail: 'Replaced' }, reason: 'Replaced', failure: undefined }
    ])('reports $verdict.kind as failed with its reason and the typed failure it ended on', async ({ verdict, reason, failure }) => {
        for (const carrier of ['ws', 'rtc'] as const) {
            const delivery = createMessageDelivery(carrier, verdict);
            const result = await createTransport(delivery)[carrier]!.send(sendInput);

            expect(result).toEqual({ transport: carrier, status: 'failed', reason, failure });
            expect(result.failure).toEqual(failure);
        }
    });

    it.each([
        { openPeerIds: [], results: [{ transport: 'rtc', status: 'failed' }, { transport: 'ws', status: 'sent' }] },
        { openPeerIds: ['peer-1'], results: [{ transport: 'rtc', status: 'sent' }] }
    ])('sends over WS too while the RTC message waits for a first neighbour, with $openPeerIds open', async ({ openPeerIds, results }) => {
        const delivery = createMessageDelivery('rtc', undefined);
        const settled = { carrier: 'rtc', msgId: delivery.handle.msgId, atMs: Date.now(), traceId: 'trace-create-rallar-crdt-message-transport' } as const;
        delivery.registry.record({ ...settled, kind: 'hop-acceptance', acceptedPeerIds: openPeerIds, refusedPeerIds: ['peer-2'] });
        delivery.registry.record({
            ...settled,
            kind: 'admission',
            verdict: { kind: 'admitted', durable: false, queuedAttempts: 1 },
            trackedReceiptAlgo: 'none'
        });
        const transport: RallarCrdtMessageTransport = {
            rtc: createTransport(delivery).rtc,
            ws: createTransport(createMessageDelivery('ws', { kind: 'admitted', durable: false, queuedAttempts: 1 })).ws
        };
        const outcome = await sendRallarCrdtSyncRequest({ request: SYNC_REQUEST, transport, strategy: 'rtc-with-ws-fallback' });

        expect(outcome).toMatchObject({ status: 'sent', results });
    });

    it('bounds a missing admission without marking the message failed', async () => {
        vi.useFakeTimers();
        const delivery = createMessageDelivery('ws', undefined);
        const sending = createTransport(delivery).ws!.send(sendInput);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(await sending).toMatchObject({ status: 'failed' });
        expect(delivery.handle.lifecycle().state).toBe('submitted');
        expect(vi.getTimerCount()).toBe(0);
    });
});
