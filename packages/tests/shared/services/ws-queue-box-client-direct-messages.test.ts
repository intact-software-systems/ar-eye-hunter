import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

interface DirectMessageFixture {
    readonly service: WsQueueBoxClientService;
    readonly socket: TestWebSocket;
    readonly events: readonly ALInboundRuntimeDiagnosticsEvent[];
    /** The ids the direct callback was given, in order. */
    readonly handed: string[];
    /** What the direct callback does with each message besides recording its id. */
    onHanded: (msgId: string) => Promise<void>;
    readStoredWorkCount(): Promise<number>;
}

const SELF = 'receiver';
const DIRECT_TOPIC = 'signals';

beforeEach(() => {
    vi.stubGlobal('WebSocket', TestWebSocket);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

describe('direct messages of the WS client', () => {
    it('hands each message to its topic\'s callback in the socket\'s turn, in arrival order, and stores none', async () => {
        const fixture = await createDirectMessageFixture();
        const msgIds = Array.from({ length: 20 }, (_, index) => `signal-${index}`);

        for (const msgId of msgIds) {
            fixture.socket.receive(JSON.stringify(createMessage(msgId)));
        }

        expect(fixture.handed).toEqual(msgIds);
        await vi.waitFor(() => expect(readInvocationOutcomes(fixture, 'signal-19')).toEqual(['returned']));
        expect(await fixture.readStoredWorkCount()).toBe(0);
        expect(readAdmissions(fixture, 'signal-0')).toEqual([['committed', 'admitted']]);
    });

    it('hands a message on in the socket\'s turn while an inbox consumer has not settled', async () => {
        const fixture = await createDirectMessageFixture();
        const entered = Promise.withResolvers<void>();
        const settled = Promise.withResolvers<void>();
        fixture.service.onAllInboxMessagesDo({
            onMessage: async () => {
                entered.resolve();
                await settled.promise;
            }
        });
        fixture.socket.receive(JSON.stringify(createMessage('note-1', { topicId: 'notes', typeId: 'notes' })));
        await entered.promise;

        fixture.socket.receive(JSON.stringify(createMessage('signal-1')));

        expect(fixture.handed).toEqual(['signal-1']);
        settled.resolve();
    });

    it.each([
        { frame: 'of another topic', topicId: 'notes', typeId: 'notes' },
        { frame: 'whose payload has another type', topicId: DIRECT_TOPIC, typeId: 'notes' },
        { frame: 'whose route has another topic', topicId: 'notes', typeId: DIRECT_TOPIC }
    ])('leaves a message $frame to the inbox', async ({ topicId, typeId }) => {
        const fixture = await createDirectMessageFixture();
        const inboxMsgIds: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                inboxMsgIds.push(message.id.msgId);
            }
        });

        fixture.socket.receive(JSON.stringify(createMessage('note-1', { topicId, typeId })));

        expect(inboxMsgIds).toEqual([]);
        await vi.waitFor(() => expect(inboxMsgIds).toEqual(['note-1']));
        expect(fixture.handed).toEqual([]);
    });

    it('hands a message that arrives again on once, also while its callback still runs', async () => {
        const fixture = await createDirectMessageFixture();
        const settled = Promise.withResolvers<void>();
        fixture.onHanded = () => settled.promise;
        const frame = JSON.stringify(createMessage('signal-1'));

        fixture.socket.receive(frame);
        fixture.socket.receive(frame);
        settled.resolve();
        await vi.waitFor(() => expect(readInvocationOutcomes(fixture, 'signal-1')).toEqual(['returned']));
        fixture.socket.receive(frame);

        expect(fixture.handed).toEqual(['signal-1']);
        expect(readAdmissions(fixture, 'signal-1')).toEqual([
            ['committed', 'admitted'],
            ['not-handled', 'duplicate'],
            ['not-handled', 'duplicate']
        ]);
    });

    it.each([
        { frame: 'past its deadline', message: () => createMessage('signal-1', { createdAtEpochMs: Date.now() - 31_000 }), reason: 'expired' },
        { frame: 'addressed to another session', message: () => createMessage('signal-1', { toPeerId: 'another' }), reason: 'not-addressed' }
    ])('hands no message on that is $frame', async ({ message, reason }) => {
        const fixture = await createDirectMessageFixture();

        fixture.socket.receive(JSON.stringify(message()));

        expect(fixture.handed).toEqual([]);
        expect(readAdmissions(fixture, 'signal-1')).toEqual([['rejected', reason]]);
    });

    it.each([
        {
            failure: 'throws',
            fail: (): Promise<void> => {
                throw new Error('callback failed');
            }
        },
        { failure: 'rejects', fail: () => Promise.reject(new Error('callback failed')) }
    ])('logs a callback that $failure and hands the next message on', async ({ fail }) => {
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createDirectMessageFixture();
        fixture.onHanded = (msgId) => msgId === 'signal-1' ? fail() : Promise.resolve();

        fixture.socket.receive(JSON.stringify(createMessage('signal-1')));
        fixture.socket.receive(JSON.stringify(createMessage('signal-2')));

        expect(fixture.handed).toEqual(['signal-1', 'signal-2']);
        await vi.waitFor(() => expect(readInvocationOutcomes(fixture, 'signal-1')).toEqual(['threw']));
        await vi.waitFor(() => expect(readInvocationOutcomes(fixture, 'signal-2')).toEqual(['returned']));
        expect(errorLog).toHaveBeenCalledExactlyOnceWith('A direct message callback failed', new Error('callback failed'));
    });

    it('drops a new message while the most that may be in flight are, and takes one again once a callback settles', async () => {
        const fixture = await createDirectMessageFixture();
        const settles: (() => void)[] = [];
        fixture.onHanded = () => new Promise((resolve) => settles.push(resolve));
        for (let index = 0; index < AL_VOLATILE_SESSION_LIMITS.maxAdmissions; index += 1) {
            fixture.socket.receive(JSON.stringify(createMessage(`signal-${index}`)));
        }

        fixture.socket.receive(JSON.stringify(createMessage('over')));
        expect(fixture.handed).toHaveLength(AL_VOLATILE_SESSION_LIMITS.maxAdmissions);
        expect(readAdmissions(fixture, 'over')).toEqual([['rejected', 'overloaded']]);

        settles[0]!();
        await vi.waitFor(() => expect(readInvocationOutcomes(fixture, 'signal-0')).toEqual(['returned']));
        await Promise.resolve();
        // Nothing noted the dropped message as handed on, so a later copy of it is taken.
        fixture.socket.receive(JSON.stringify(createMessage('over')));
        expect(fixture.handed.at(-1)).toBe('over');
        fixture.socket.receive(JSON.stringify(createMessage('over-again')));
        expect(fixture.handed.at(-1)).toBe('over');
        settles.forEach((settle) => settle());
    });

    it('drops a new message past the bytes that may be in flight, and takes one again once they are not', async () => {
        const fixture = await createDirectMessageFixture();
        const settled = Promise.withResolvers<void>();
        fixture.onHanded = () => settled.promise;
        const text = 'x'.repeat(60_000);
        const fitting = Math.floor(AL_VOLATILE_SESSION_LIMITS.maxBytes / text.length);

        for (let index = 0; index <= fitting; index += 1) {
            fixture.socket.receive(JSON.stringify(createMessage(`signal-${index}`, { text })));
        }

        // Each envelope is the text and up to 1,000 bytes around it.
        expect(fixture.handed.length).toBeLessThanOrEqual(fitting);
        expect(fixture.handed.length).toBeGreaterThanOrEqual(Math.floor(AL_VOLATILE_SESSION_LIMITS.maxBytes / (text.length + 1_000)));

        settled.resolve();
        await vi.waitFor(() => expect(readInvocationOutcomes(fixture, 'signal-0')).toEqual(['returned']));
        fixture.socket.receive(JSON.stringify(createMessage('after', { text })));
        expect(fixture.handed.at(-1)).toBe('after');
    });

    it('gives the consumers of every message a direct one too, whose slow or failing handling holds nothing back', async () => {
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createDirectMessageFixture();
        const seen: string[] = [];
        fixture.service.onAnyInboxMessageDo('any', {
            onMessage: async (message) => {
                seen.push(message.id.msgId);
                throw new Error('listener failed');
            }
        });

        fixture.socket.receive(JSON.stringify(createMessage('signal-1')));
        fixture.socket.receive(JSON.stringify(createMessage('signal-2')));

        expect(fixture.handed).toEqual(['signal-1', 'signal-2']);
        await vi.waitFor(() => expect(errorLog).toHaveBeenCalledWith('A direct message callback failed', new Error('listener failed')));
        expect(seen).toEqual(['signal-1', 'signal-2']);
    });

    it('takes every message while a listener of all messages has settled none', async () => {
        const fixture = await createDirectMessageFixture();
        const seen: string[] = [];
        fixture.service.onAnyInboxMessageDo('any', {
            onMessage: (message) => {
                seen.push(message.id.msgId);
                return new Promise(() => {});
            }
        });
        const msgIds = Array.from({ length: AL_VOLATILE_SESSION_LIMITS.maxAdmissions + 1 }, (_, index) => `signal-${index}`);

        for (const msgId of msgIds) {
            fixture.socket.receive(JSON.stringify(createMessage(msgId)));
            await Promise.resolve();
        }

        await vi.waitFor(() => expect(seen).toEqual(msgIds));
        expect(fixture.handed).toEqual(msgIds);
    });

    it('gives a fast message of any topic to the listeners in the socket\'s turn, once, in arrival order, and stores none', async () => {
        const fixture = await createDirectMessageFixture();
        const seen: string[] = [];
        // A listener that never settles holds no later message back, however many it leaves unsettled.
        fixture.service.onAnyInboxMessageDo('any', {
            onMessage: (message) => {
                seen.push(message.id.msgId);
                return new Promise(() => {});
            }
        });
        const msgIds = Array.from({ length: AL_VOLATILE_SESSION_LIMITS.maxAdmissions + 1 }, (_, index) => `jump-${index}`);

        for (const msgId of msgIds) {
            const frame = JSON.stringify(createFastMessage(msgId));
            fixture.socket.receive(frame);
            fixture.socket.receive(frame);
        }

        expect(seen).toEqual(msgIds);
        expect(readAdmissions(fixture, 'jump-0')).toEqual([['committed', 'admitted'], ['not-handled', 'duplicate']]);
        expect(await fixture.readStoredWorkCount()).toBe(0);
    });

    it('takes a fast message while every place in flight of a direct topic is taken', async () => {
        const fixture = await createDirectMessageFixture();
        fixture.onHanded = () => new Promise(() => {});
        for (let index = 0; index <= AL_VOLATILE_SESSION_LIMITS.maxAdmissions; index += 1) {
            fixture.socket.receive(JSON.stringify(createMessage(`signal-${index}`)));
        }

        fixture.socket.receive(JSON.stringify(createFastMessage('jump')));

        expect(readAdmissions(fixture, `signal-${AL_VOLATILE_SESSION_LIMITS.maxAdmissions}`)).toEqual([['rejected', 'overloaded']]);
        expect(readAdmissions(fixture, 'jump')).toEqual([['committed', 'admitted']]);
    });

    it('gives a fast message to nobody when nobody listens as it arrives, or its deadline passed', async () => {
        const fixture = await createDirectMessageFixture();
        const seen: string[] = [];
        fixture.socket.receive(JSON.stringify(createFastMessage('too-early')));
        fixture.service.onAnyInboxMessageDo('any', {
            onMessage: async (message) => {
                seen.push(message.id.msgId);
            }
        });

        fixture.socket.receive(JSON.stringify(createFastMessage('too-late', { createdAtEpochMs: Date.now() - 31_000 })));
        fixture.socket.receive(JSON.stringify(createFastMessage('jump')));

        expect(readAdmissions(fixture, 'too-late')).toEqual([['rejected', 'expired']]);
        expect(seen).toEqual(['jump']);
        expect(await fixture.readStoredWorkCount()).toBe(0);
    });

    it('hands nothing on once the client is closed', async () => {
        const fixture = await createDirectMessageFixture();
        await fixture.service.close();

        expect((await fixture.service.acceptIncomingMessage(createMessage('signal-1'))).right).toEqual({ kind: 'disposed' });

        expect(fixture.handed).toEqual([]);
    });
});

async function createDirectMessageFixture(): Promise<DirectMessageFixture> {
    const events: ALInboundRuntimeDiagnosticsEvent[] = [];
    const inboundVolatileStores = createVolatileALInboundRuntimeStores({ namespace: 'direct-messages' }, undefined);
    const handOvers = new AtMostOnceRuns<string>({ maxKeys: 4_096 });
    const queueEngine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        queueEngine,
        socket: new JsonWebSocketClient('ws://direct-messages', createPassThroughTransportFaultPort()),
        outbox: new InMemoryQueueBox(),
        sessionId: SELF,
        serverPeerId: 'server',
        inboundVolatileStores,
        inboundDiagnostics: (event) => events.push(event),
        appHandOvers: {
            noteHanded: ({ senderId, msgId }) => handOvers.note(`${senderId} ${msgId}`),
            isHanded: ({ senderId, msgId }) => handOvers.isKnown(`${senderId} ${msgId}`)
        }
    }).enableDefaultCallbacks();
    queueEngine.start();
    const handed: string[] = [];
    const connecting = service.socket.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1);
    if (socket === undefined) {
        throw new Error('Expected a WebSocket');
    }
    socket.open();
    await connecting;
    onTestFinished(async () => {
        await service.close();
        await queueEngine.stop();
    });
    const fixture: DirectMessageFixture = {
        service,
        socket,
        events,
        handed,
        onHanded: () => Promise.resolve(),
        readStoredWorkCount: async () => (await inboundVolatileStores.workQueue.getAllKeys()).length
    };
    service.onDirectMessageDo(DIRECT_TOPIC, {
        onMessage: (message) => {
            handed.push(message.id.msgId);
            return fixture.onHanded(message.id.msgId);
        }
    });
    return fixture;
}

interface MessageOptions {
    readonly topicId?: string;
    readonly typeId?: string;
    readonly toPeerId?: string;
    readonly createdAtEpochMs?: number;
    readonly text?: string;
}

function createMessage(msgId: string, options: MessageOptions = {}): ALMessage {
    const { topicId = DIRECT_TOPIC, typeId = DIRECT_TOPIC, toPeerId = SELF } = options;
    const message = newALUnicastMessage({
        createdAtEpochMs: options.createdAtEpochMs ?? Date.now(),
        senderId: 'sender',
        route: newALEventRoute(topicId, toPeerId),
        toPeerId,
        typeId,
        resource: { text: options.text ?? '' },
        options: { ttlMs: 30_000 }
    });
    return { ...message, id: { ...message.id, msgId } };
}

function createFastMessage(msgId: string, options: MessageOptions = {}): ALMessage {
    const message = createMessage(msgId, { topicId: 'app.jump', typeId: 'app.jump.v1', ...options });
    return { ...message, delivery: { ...message.delivery, reliability: 'fast', ack: 'none' } };
}

function readAdmissions(fixture: DirectMessageFixture, msgId: string): readonly (readonly [string, string])[] {
    return fixture.events.flatMap((event) => event.kind === 'admission-outcome' && event.msgId === msgId ? [[event.outcome, event.reason] as const] : []);
}

function readInvocationOutcomes(fixture: DirectMessageFixture, msgId: string): readonly string[] {
    return fixture.events.flatMap((event) => event.kind === 'consumer-invocation' && event.msgId === msgId ? [event.outcome] : []);
}
