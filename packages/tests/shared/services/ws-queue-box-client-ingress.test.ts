import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import type { ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient, type OnWebSocketMessageCallback } from '@shared/websocket/json-web-socket-client.ts';

import { peekOutboundWorkReadyAt } from '../alm/outbound-runtime-test-fixture.ts';
import { runTurnsUntil } from '../run-turns-until.ts';
import { waitForSettledALInboundWork } from '../wait-for-al-inbound-work.ts';
import { waitForOwnedQueueWork } from '../wait-for-owned-queue-work.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const APPLICATION_TYPE_ID = 'app.notes';
/** Ample for a free inbound worker to hand on a received event, and to run again one whose claim was not renewed. */
const INBOUND_WORKER_TURN_MS = 5_000;

interface ClientIngressFixture {
    readonly service: WsQueueBoxClientService;
    readonly socket: TestWebSocket;
    readonly admissionStore: ALInboundAdmissionStore;
    readonly outboundStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>;
    readonly outboundStores: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly outbox: InMemoryQueueBox;
    readonly admission: ALAdmissionMemoryState;
    readonly delivered: ALMessage[];
}

describe('WS client typed ingress and transport effects', () => {
    beforeEach(() => {
        onTestFinished(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
            vi.unstubAllGlobals();
            TestWebSocket.instances.length = 0;
        });
    });

    it('rejects malformed and oversized input before admission and still delivers valid traffic', async () => {
        const fixture = await createClientIngressFixture();
        const message = createIncomingMessage();
        const malformed = { ...message, payload: { ...message.payload, resource: '{' } };
        const oversized = { ...message, diagnostics: { visitedPeerIds: Array.from({ length: 65 }, () => 'peer') } };

        expect((await fixture.service.acceptIncomingMessage(malformed)).left?.code).toBe('malformed');
        expect((await fixture.service.acceptIncomingMessage(oversized)).left?.code).toBe('oversized');
        expect(fixture.admission.data.size).toBe(0);
        expect(await fixture.admission.workQueue.getAllKeys()).toEqual([]);
        expect(await fixture.outbox.getAllKeys()).toEqual([]);
        expect(fixture.socket.sent).toEqual([]);
        expect(fixture.delivered).toEqual([]);

        const accepted = await fixture.service.acceptIncomingMessage(message);
        expect(accepted.right?.kind).toBe('admitted');
        await expect.poll(() => fixture.delivered).toEqual([message]);
    });

    it('hands a fast message to the listeners once, also when its frame comes twice', async () => {
        const fixture = await createClientIngressFixture();
        const message = createIncomingMessage();
        const fast: ALMessage = { ...message, delivery: { reliability: 'fast', ack: 'none' }, qos: undefined };

        expect((await fixture.service.acceptIncomingMessage(fast)).right?.kind).toBe('admitted');
        expect((await fixture.service.acceptIncomingMessage(fast)).right?.kind).toBe('duplicate');

        await expect.poll(() => fixture.delivered.map(({ id }) => id.msgId)).toEqual([fast.id.msgId]);
        expect(fixture.socket.sent).toEqual([]);
    });

    it.each(['owned', 'shared'] as const)('replays without new ingress when a matching consumer registers with an %s engine', async (ownership) => {
        const fixture = await createClientIngressFixture();
        fixture.service.removeAnyInboxMessageCallback('test-observer');
        const message = createIncomingMessage();
        await fixture.service.acceptIncomingMessage(message);
        const keys = await fixture.admission.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        expect(await fixture.admission.workQueue.getItem(keys[0])).toMatchObject({ status: 'NEW', dequeueAudit: { attempts: 0 } });
        await fixture.service.close();

        const engine = new InboxOutboxEngine();
        engine.start();
        const replay = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            outbox: new InMemoryQueueBox(),
            socket: new JsonWebSocketClient('ws://configured-server', createPassThroughTransportFaultPort()),
            sessionId: 'self',
            serverPeerId: 'server',
            inboundStores: { admissionStore: fixture.admissionStore, workQueue: fixture.admission.workQueue },
            queueEngine: ownership === 'shared' ? engine : undefined
        });
        onTestFinished(async () => {
            const outcomes = await Promise.allSettled([replay.close(), engine.stop()]);
            const failure = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        const delivered: string[] = [];
        replay.onInboxMessageDo('unrelated.v1', {
            onMessage: async () => {
                delivered.push('wrong consumer');
            }
        });
        await engine.runOnce();
        expect(await fixture.admission.workQueue.getItem(keys[0])).toMatchObject({ status: 'NEW', dequeueAudit: { attempts: 0 } });
        replay.onInboxMessageDo('message.v1', {
            onMessage: async (incoming) => {
                delivered.push(incoming.id.msgId);
            }
        });

        await expect.poll(() => fixture.admission.workQueue.getItem(keys[0])).toMatchObject({ status: 'COMPLETED', dequeueAudit: { attempts: 1 } });
        expect(delivered).toEqual([message.id.msgId]);
    });

    it('accepts the logical origin relayed by its configured server without rewriting the candidate', async () => {
        const fixture = await createClientIngressFixture();
        const message = createIncomingMessage();
        Object.freeze(message.id);
        Object.freeze(message.route);
        Object.freeze(message.targets);
        Object.freeze(message.payload);
        Object.freeze(message);

        const accepted = await fixture.service.acceptIncomingMessage(message);

        expect(accepted.right?.kind).toBe('admitted');
        await expect.poll(() => fixture.delivered).toEqual([message]);
        expect(fixture.delivered[0].id.senderId).toBe('logical-origin');
    });

    it.each([-1, 0, 1])('checks remaining consumer expiry after a handler returns at deadline %+i ms', async (offsetMs) => {
        let nowMs = 10_000;
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        const fixture = await createClientIngressFixture();
        const expiresAtMs = nowMs + 1_000;
        const delivered: string[] = [];
        fixture.service.onInboxMessageDo('message.v1', {
            onMessage: async () => {
                delivered.push('specific');
                await Promise.resolve();
                nowMs = expiresAtMs + offsetMs;
            }
        });
        fixture.service.onAllInboxMessagesDo({
            onMessage: async () => {
                delivered.push('wildcard');
            }
        });
        const message = { ...createIncomingMessage(), constraints: { expiresAtMs } };

        await fixture.service.acceptIncomingMessage(message);

        await waitForSettledALInboundWork(fixture.admission.workQueue);
        expect(delivered).toEqual(offsetMs < 0 ? ['specific', 'wildcard'] : ['specific']);
        expect(fixture.delivered).toEqual(offsetMs < 0 ? [message] : []);
    });

    // Slice 2 step 4 of the live delivery plan (the application event) deletes this test and the two rows after
    // it, for an event its application sends as immediate.
    it('baseline of the outbox path: writes an application event to an open socket after its admission has returned, before any timer', async () => {
        // Timers are held and never advanced: whatever is written below was written without one.
        vi.useFakeTimers();
        const fixture = await createClientIngressFixture();
        const event = createApplicationEvent('self', 'peer-2');

        const admitting = fixture.service.enqueueOutboxIfAbsent(event);

        expect(fixture.socket.sent).toEqual([]);
        await admitting;
        // Its admission stored three rows in the outbox.
        const rows = await Promise.all((await fixture.outbox.getAllKeys()).map((key) => fixture.outbox.getItem(key)));
        expect(rows.map((row) => row?.key.topicId).sort()).toEqual(['AL_OUTBOUND', 'AL_OUTBOUND_IDENTITY', 'AL_OUTBOUND_MESSAGE']);
        await runTurnsUntil(() => fixture.socket.sent.length === 1);
        expect(fixture.socket.sent).toEqual([JSON.stringify(event)]);
    });

    // A claim is renewed until its row is within 15 s of its end (a 10 s lease and half a lease): a message that lives
    // 30 s and is still being handled 15 s after its receipt loses its claim and runs again once the handler returns.
    // Delivery is at-least-once, a stated limit (the ALM limits page, "Delivery and repeats"; D1117 rulings 9
    // and 10). `al-work-claim-leases.test.ts` pins the renewal; these rows record what the recipient sees.
    it.each([
        {
            outcome:
                'hands it on once the handler returns within its lifetime, and the earlier one, still with its handler within 15 s of its end, a second time',
            waitMs: 20_000,
            handedInAll: ['held', 'waiting', 'held']
        },
        { outcome: 'never hands it on when the handler returns after its lifetime', waitMs: 35_000, handedInAll: ['held'] }
    ])(
        'baseline of the inbound worker path: hands a received application event on before any timer, no later one while its handler has not returned, and $outcome',
        async (
            { waitMs, handedInAll }
        ) => {
            vi.useFakeTimers();
            const fixture = await createClientIngressFixture();
            // Each event lives 30 s from its creation.
            const events = { held: createApplicationEvent('peer-1', 'self'), waiting: createApplicationEvent('peer-1', 'self') };
            const returned = Promise.withResolvers<void>();
            const handed: string[] = [];
            fixture.service.onInboxMessageDo(APPLICATION_TYPE_ID, {
                onMessage: async (message) => {
                    const name = message.id.msgId === events.held.id.msgId ? 'held' : 'waiting';
                    handed.push(name);
                    if (name === 'held' && handed.length === 1) {
                        await returned.promise;
                    }
                }
            });

            fixture.socket.receive(JSON.stringify(events.held));

            expect(handed).toEqual([]);
            // Timers are not advanced here: the event is handed on without one.
            await runTurnsUntil(() => handed.length === 1);
            expect(handed).toEqual(['held']);

            fixture.socket.receive(JSON.stringify(events.waiting));
            await vi.advanceTimersByTimeAsync(waitMs);

            expect(handed).toEqual(['held']);
            returned.resolve();
            await vi.advanceTimersByTimeAsync(INBOUND_WORKER_TURN_MS);
            expect(handed).toEqual(handedInAll);
        }
    );

    it('consumes malformed live socket input without throwing or poisoning the next message', async () => {
        const fixture = await createClientIngressFixture();
        const message = createIncomingMessage();

        fixture.socket.receive(JSON.stringify({ ...message, id: { ...message.id, v: 99 } }));
        fixture.socket.receive(JSON.stringify(message));

        await vi.waitFor(() => expect(fixture.delivered).toEqual([message]));
        expect(fixture.socket.sent).toEqual([]);
    });

    it('rejects an oversized live serialization before parsing even when its decoded envelope would be small', async () => {
        const fixture = await createClientIngressFixture();
        const message = createIncomingMessage();
        const serialized = ' '.repeat(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes) + JSON.stringify(message);
        const parse = vi.spyOn(JSON, 'parse');

        fixture.socket.receive(serialized);

        expect(parse.mock.calls.some(([value]) => value === serialized)).toBe(false);
        expect(fixture.admission.data.size).toBe(0);
        expect(fixture.delivered).toEqual([]);
        fixture.socket.receive(JSON.stringify(message));
        await vi.waitFor(() => expect(fixture.delivered).toEqual([message]));
    });

    it('does not admit input after the client is closed', async () => {
        const fixture = await createClientIngressFixture();
        const closing = fixture.service.close();

        const accepted = await fixture.service.acceptIncomingMessage(createIncomingMessage());

        expect(accepted.right?.kind).toBe('disposed');
        await closing;
        expect(fixture.admission.data.size).toBe(0);
        expect(fixture.delivered).toEqual([]);
    });

    it('close joins its actual default outbound owner scheduled readiness read', async () => {
        const fixture = await createClientIngressFixture();
        vi.useFakeTimers();
        await fixture.service.enqueueOutboxAllIfAbsent([]);
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const readPages = fixture.outboundStores.workQueue.readWorkPages.bind(fixture.outboundStores.workQueue);
        let readFinished = false;
        vi.spyOn(fixture.outboundStores.workQueue, 'readWorkPages').mockImplementation(async (queries) => {
            entered.resolve();
            await release.promise;
            const pages = await readPages(queries);
            readFinished = true;
            return pages;
        });
        await vi.advanceTimersByTimeAsync(0);
        await entered.promise;
        let closed = false;
        const closing = fixture.service.close().then(() => {
            closed = true;
        });
        try {
            expect(fixture.socket.readyState).not.toBe(WebSocket.OPEN);
            await vi.advanceTimersByTimeAsync(0);
            expect(readFinished).toBe(false);
            expect(closed, 'Client close completed before its default owner storage read').toBe(false);
        }
        finally {
            release.resolve();
            await closing;
        }
        expect(readFinished).toBe(true);
        expect(closed).toBe(true);
    });

    it('returns close completion only after its running inbound consumer settles', async () => {
        const fixture = await createClientIngressFixture();
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        fixture.service.onInboxMessageDo('message.v1', {
            onMessage: async () => {
                entered.resolve();
                await release.promise;
            }
        });
        await fixture.service.acceptIncomingMessage(createIncomingMessage());
        await entered.promise;
        let closed = false;
        const closing = Promise.resolve(fixture.service.close()).then(() => {
            closed = true;
        });
        try {
            expect(fixture.socket.readyState).not.toBe(WebSocket.OPEN);
            expect((await fixture.service.acceptIncomingMessage(createIncomingMessage())).right?.kind).toBe('disposed');
            expect(closed, 'client close completed while its consumer was still running').toBe(false);
            release.resolve();
            await closing;
            expect(closed).toBe(true);
        }
        finally {
            release.resolve();
            await closing;
        }
    });

    it('stops later consumers when closed during a handler', async () => {
        const fixture = await createClientIngressFixture();
        const started = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        onTestFinished(() => resume.resolve());
        fixture.service.onInboxMessageDo('message.v1', {
            onMessage: async () => {
                started.resolve();
                await resume.promise;
            }
        });
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                fixture.delivered.push(message);
            }
        });
        const receiving = fixture.service.acceptIncomingMessage(createIncomingMessage());
        await started.promise;

        const closing = fixture.service.close();
        resume.resolve();
        await receiving;
        await closing;
        await waitForOwnedQueueWork(fixture.admission.workQueue);

        expect(fixture.delivered).toEqual([]);
    });

    it('retries a failed socket submission instead of retiring its durable effect', async () => {
        vi.useFakeTimers();
        const fixture = await createClientIngressFixture();
        vi.spyOn(fixture.socket, 'send').mockImplementationOnce(() => {
            throw new Error('connection interrupted during send');
        });
        const incoming = createIncomingMessage();
        const message: ALMessage = {
            ...incoming,
            id: { ...incoming.id, ts: Date.now(), senderId: 'self' },
            targets: { mode: 'unicast', toPeerId: 'logical-origin' }
        };

        const result = await fixture.service.enqueueOutboxIfAbsent(message);
        await vi.advanceTimersByTimeAsync(0);
        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(fixture.socket.sent).toEqual([]);
        const retryAtMs = await peekOutboundWorkReadyAt(
            fixture.outboundStores.workQueue,
            fixture.outboundStore.namespace
        );
        if (retryAtMs === undefined) {
            throw new Error('Expected retained retry work after the failed socket submission');
        }
        expect(retryAtMs).toBeGreaterThan(Date.now());
        await vi.advanceTimersByTimeAsync(retryAtMs - Date.now() - 1);
        expect(fixture.socket.sent).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(fixture.socket.sent.map((serialized) => JSON.parse(serialized))).toMatchObject([message]);
        expect(fixture.delivered).toEqual([]);
    });

    it('retains accepted local delivery when an application handler fails and retries it', async () => {
        let nowMs = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        const fixture = await createClientIngressFixture();
        let available = false;
        fixture.service.onInboxMessageDo('message.v1', {
            onMessage: async () => {
                if (!available) {
                    throw new Error('Application handler is temporarily unavailable');
                }
            }
        });
        const message = createIncomingMessage();

        expect((await fixture.service.acceptIncomingMessage(message)).right?.kind).toBe('admitted');
        const keys = await fixture.admission.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        await expect.poll(() => fixture.admission.workQueue.getItem(keys[0])).toMatchObject({ status: 'RETRY', dequeueAudit: { attempts: 1 } });
        expect(fixture.delivered).toEqual([]);
        const retry = (await fixture.admission.workQueue.getItem(keys[0]))!;
        expect(retry).toMatchObject({ status: 'RETRY', dequeueAudit: { attempts: 1 } });
        available = true;
        nowMs = retry.dequeueAudit.nextTs!.epochMilliseconds;
        await vi.waitFor(() => expect(fixture.delivered).toEqual([message]));
    });

    // The receipt control its store could not persist stays with the inbound owner, which retries it.
    it('retries a receipt control whose admission answers storage-unavailable', async () => {
        const fixture = await createClientIngressFixture();
        vi.spyOn(fixture.service, 'enqueueOutboxAllIfAbsent').mockImplementation(async (messages) =>
            messages.map((message) => ({
                verdict: {
                    kind: 'storage-unavailable',
                    cause: 'quota',
                    detail: 'QuotaExceededError: The quota has been exceeded.'
                },
                message,
                entries: [],
                reason: 'QuotaExceededError: The quota has been exceeded.',
                trackedReceiptAlgo: 'none'
            }))
        );
        const message: ALMessage = {
            ...createIncomingMessage(),
            qos: { ack: { algo: 'hop' }, durability: { algo: 'volatile' } }
        };

        expect((await fixture.service.acceptIncomingMessage(message)).right?.kind).toBe('admitted');

        await expect.poll(() => readControlWorkStatuses(fixture)).toEqual(['RETRY']);
    });

    it('hands a second copy of a receipted room message from its server to the application once and answers it nothing', async () => {
        // Pins D15 of the live-path resend: a page answers its first copy with its ACK and drops a second one unanswered,
        // so a resend repairs a missed copy and never a lost ACK.
        const fixture = await createClientIngressFixture();
        const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
        const incoming = createIncomingMessage();
        const message: ALMessage = {
            ...incoming,
            id: { ...incoming.id, ts: Date.now() },
            route: { ...incoming.route, contextId: room.groupId },
            targets: { mode: 'broadcast', scope: 'room', groupRef: room },
            delivery: { reliability: 'at-least-once', ack: 'receiver' }
        };

        expect((await fixture.service.acceptIncomingMessage(message)).right?.kind).toBe('admitted');
        await expect.poll(() => fixture.delivered).toEqual([message]);
        await waitForSettledALInboundWork(fixture.admission.workQueue);
        const answeredFirst = readSentControlTypeIds(fixture);
        expect((await fixture.service.acceptIncomingMessage(message)).right?.kind).toBe('duplicate');
        await waitForSettledALInboundWork(fixture.admission.workQueue);

        expect(fixture.delivered).toEqual([message]);
        expect([answeredFirst, readSentControlTypeIds(fixture)]).toEqual([[AL_CONTROL_ACK_TYPE_ID], [AL_CONTROL_ACK_TYPE_ID]]);
    });

    it('ignores a native event whose connection was replaced while an earlier listener was waiting', async () => {
        vi.useFakeTimers();
        const fixture = await createClientIngressFixture({
            onMessage: async () => await new Promise<void>((resolve) => setTimeout(resolve, 1))
        });
        const message = createIncomingMessage();
        fixture.socket.receive(JSON.stringify(message));
        fixture.socket.disconnect(1006, 'connection-lost');
        const reconnected = fixture.service.socket.connect();
        await Promise.resolve();
        const current = TestWebSocket.instances.at(-1)!;
        current.open();
        await reconnected;

        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.delivered).toEqual([]);
        expect(fixture.admission.data.size).toBe(0);

        current.receive(JSON.stringify(message));
        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.delivered).toEqual([message]);
    });
});

async function createClientIngressFixture(
    beforeMessage: OnWebSocketMessageCallback | undefined = undefined
): Promise<ClientIngressFixture> {
    const { client, socket } = await connectClientIngressSocket(beforeMessage);
    const admission = createInMemoryALAdmissionState();
    const outbox = new InMemoryQueueBox(new Map());
    const delivered: ALMessage[] = [];
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({
        outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), Date.now),
        decodePrepared: decodeALOutboundTransportMessage
    });
    const admissionStore = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: 'ws-client-ingress',
        backend: new InMemoryAdmissionBackend(admission, Date.now),
        orderingTrackTtlMs: 300000,
        supersedenceTrackTtlMs: 300000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox,
        socket: client,
        sessionId: 'self',
        serverPeerId: 'server',
        inboundStores: { admissionStore, workQueue: admission.workQueue },
        outboundStores
    }).enableDefaultCallbacks();
    service.onAnyInboxMessageDo('test-observer', {
        onMessage: async (message) => {
            delivered.push(message);
        }
    });
    onTestFinished(() => service.close());
    return {
        service,
        socket,
        admissionStore,
        outboundStore: outboundStores.admissionStore,
        outboundStores,
        outbox,
        admission,
        delivered
    };
}

interface ClientIngressConnection {
    readonly client: JsonWebSocketClient;
    readonly socket: TestWebSocket;
}

async function connectClientIngressSocket(beforeMessage: OnWebSocketMessageCallback | undefined): Promise<ClientIngressConnection> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const client = new JsonWebSocketClient('ws://configured-server', createPassThroughTransportFaultPort());
    if (beforeMessage) {
        client.onWebSocketMessageDo('earlier-listener', beforeMessage);
    }
    const connected = client.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1)!;
    socket.open();
    await connected;
    return { client, socket };
}

/** The payload type of each frame the page wrote to its server. */
function readSentControlTypeIds(fixture: ClientIngressFixture): readonly string[] {
    return fixture.socket.sent.map((serialized) => (JSON.parse(serialized) as ALMessage).payload.typeId);
}

async function readControlWorkStatuses(fixture: ClientIngressFixture): Promise<readonly string[]> {
    const entries = await Promise.all(
        (await fixture.admission.workQueue.getAllKeys()).map((key) => fixture.admission.workQueue.getItem(key))
    );
    return entries
        .filter((entry) => entry !== undefined)
        .filter((entry) => decodeALInboundWorkEntry(entry, fixture.admissionStore.namespace).payload.kind === 'send-control')
        .map((entry) => entry.status);
}

/** A best-effort application unicast event as its sender's WS carrier writes it. */
function createApplicationEvent(senderId: string, toPeerId: string): ALMessage {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute(APPLICATION_TYPE_ID, toPeerId),
        toPeerId,
        typeId: APPLICATION_TYPE_ID,
        resource: { text: 'note' }
    });
    return toALOutboundMessage(message, normalizeALQosPolicy(message).effective);
}

function createIncomingMessage(): ALMessage {
    return {
        id: { v: 4, msgId: 'message-1', ts: 1, senderId: 'logical-origin', traceId: 'trace-ws-queue-box-client-ingress' },
        route: { topicId: 'topic', resourceId: 'resource', contextId: 'context' },
        targets: { mode: 'unicast', toPeerId: 'self' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
    };
}
