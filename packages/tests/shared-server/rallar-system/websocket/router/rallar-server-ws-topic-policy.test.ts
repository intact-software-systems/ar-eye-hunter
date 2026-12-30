import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { decodeRallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.ts';
import { isRallarServerWsCarriedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-carried-topic.ts';
import { isRallarServerWsOversizedPayload } from '@shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts';
import { isRallarServerWsRefusedLivePublication } from '@shared/api/ws-topic-policy/is-rallar-server-ws-refused-live-publication.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';

const SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

/** A NACK of any other reason is stated as such, so it never equals an answer of the shared rules. */
type IngressAnswer = 'admitted' | 'unknown-topic' | 'live-on-outbox' | `nack ${string}`;

interface PolicyFixture {
    readonly service: WsQueueBoxServerService;
    readonly router: RallarServerWsRouter;
    readonly origin: TestWebSocket;
    readonly grantedTopics: WsGrantedTopicSet;
}

describe('RallarServerWsRouter.getTopicPolicy', () => {
    it('states the router\'s defaults, its own payload limit, and no topic or proxy route before any declaration', () => {
        expect(createPolicyFixture({}).router.getTopicPolicy()).toStrictEqual({
            defaultFanout: 'live-only',
            allowImplicitUserTopics: true,
            topics: [],
            proxyRoutes: [],
            maxPayloadBytes: 65_536
        });
        expect(
            createPolicyFixture({ defaultFanout: 'outbox', allowImplicitUserTopics: false, maxPayloadBytes: 1_024 }).router
                .getTopicPolicy()
        ).toStrictEqual({
            defaultFanout: 'outbox',
            allowImplicitUserTopics: false,
            topics: [],
            proxyRoutes: [],
            maxPayloadBytes: 1_024
        });
    });

    it.each([Number.POSITIVE_INFINITY, Number.NaN, -1])(
        'refuses at construction a payload limit of %s, which is not a finite number of bytes',
        (maxPayloadBytes) => {
            expect(() => createPolicyFixture({ maxPayloadBytes })).toThrow(/maxPayloadBytes/);
        }
    );

    it('states each declared topic as plain data with its resolved fanout, and a type id, a scope and a payload limit only where it names one', () => {
        const { router } = createPolicyFixture({ defaultFanout: 'none' });
        router
            .defineTopic({ topicId: 'app.chat', participation: 'members' })
            .defineTopic({
                topicId: 'app.stored',
                typeId: 'stored.v1',
                participation: 'members',
                scope: 'app',
                fanout: 'outbox',
                maxPayloadBytes: 1_024,
                validate: () => true,
                authorize: () => true
            })
            .defineTopic({
                topicId: 'room.feed',
                typeId: 'feed.v1',
                participation: 'granted',
                scope: 'room',
                fanout: 'live-only',
                serverProducerIds: ['director']
            })
            .defineTopic({
                topicId: 'rallar.room.authority',
                participation: 'server',
                scope: 'room',
                fanout: 'live-only',
                serverProducerIds: ['authority']
            });

        expect(router.getTopicPolicy().topics).toStrictEqual([
            { topicId: 'app.chat', participation: 'members', fanout: 'none' },
            {
                topicId: 'app.stored',
                typeId: 'stored.v1',
                participation: 'members',
                scope: 'app',
                fanout: 'outbox',
                maxPayloadBytes: 1_024
            },
            { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted', scope: 'room', fanout: 'live-only' },
            { topicId: 'rallar.room.authority', participation: 'server', scope: 'room', fanout: 'live-only' }
        ]);
    });

    it('states each proxy rule\'s selector, its own fanout where it names one, and whether it suppresses the default', () => {
        const { router } = createPolicyFixture({});
        router.proxy({
            id: 'moves-to-outbox',
            from: { typeId: 'move.v1' },
            fanout: 'outbox',
            targets: () => ({ mode: 'unicast', toPeerId: 'receiver' })
        });
        router.proxy({ id: 'chat-relay', from: { topicId: 'app.chat' }, suppressDefaultFanout: true });

        expect(router.getTopicPolicy().proxyRoutes).toStrictEqual([
            { from: { typeId: 'move.v1' }, fanout: 'outbox', suppressDefaultFanout: false },
            { from: { topicId: 'app.chat' }, suppressDefaultFanout: true }
        ]);
    });

    it('leaves out a topic removed with removeTopic and a disposed proxy rule', () => {
        const { router } = createPolicyFixture({});
        router
            .defineTopic({ topicId: 'app.chat', participation: 'members' })
            .defineTopic({ topicId: 'app.stored', participation: 'members', fanout: 'outbox' });
        const disposeProxy = router.proxy({ id: 'stored-relay', from: { topicId: 'app.stored' } });

        expect(router.removeTopic({ topicId: 'app.stored' })).toBe(true);
        expect(disposeProxy()).toBe(true);

        expect(router.getTopicPolicy()).toStrictEqual({
            defaultFanout: 'live-only',
            allowImplicitUserTopics: true,
            topics: [{ topicId: 'app.chat', participation: 'members', fanout: 'live-only' }],
            proxyRoutes: [],
            maxPayloadBytes: 65_536
        });
    });
});

describe('RallarServerWsRouter.defineTopic', () => {
    it.each([Number.POSITIVE_INFINITY, Number.NaN, -1])(
        'refuses a declaration whose payload limit of %s is not a finite number of bytes, and declares nothing',
        (maxPayloadBytes) => {
            const { router } = createPolicyFixture({});

            expect(() => router.defineTopic({ topicId: 'app.capped', participation: 'members', maxPayloadBytes }))
                .toThrow(/maxPayloadBytes/);
            expect(router.getTopicPolicy().topics).toStrictEqual([]);
        }
    );
});

describe('decodeRallarServerWsTopicPolicy over the router\'s advertised policy', () => {
    it('decodes the policy the router reads, after a JSON round trip, to the same value', () => {
        const { router } = createPolicyFixture({ defaultFanout: 'outbox', allowImplicitUserTopics: false });
        router
            .defineTopic({ topicId: 'app.chat', participation: 'members', maxPayloadBytes: 2_048 })
            .defineTopic({
                topicId: 'room.feed',
                typeId: 'feed.v1',
                participation: 'granted',
                scope: 'room',
                fanout: 'live-only',
                serverProducerIds: []
            });
        router.proxy({ id: 'moves', from: { typeId: 'move.v1' }, fanout: 'none', suppressDefaultFanout: true });
        router.proxy({ id: 'chat-relay', from: { topicId: 'app.chat' } });
        const policy = router.getTopicPolicy();

        expect(decodeRallarServerWsTopicPolicy(JSON.parse(JSON.stringify(policy))).right).toStrictEqual(policy);
    });

    it('decodes a policy whose proxy rule names an empty topic id and whose declaration names an empty type id', () => {
        const { router } = createPolicyFixture({});
        router.defineTopic({ topicId: 'app.chat', typeId: '', participation: 'members' });
        router.proxy({ id: 'empty-topic', from: { topicId: '', typeId: 'move.v1' }, fanout: 'outbox' });
        const policy = router.getTopicPolicy();

        expect(decodeRallarServerWsTopicPolicy(JSON.parse(JSON.stringify(policy))).right).toStrictEqual(policy);
    });
});

describe('RallarServerWsRouter.removeTopic and the granted topic set', () => {
    it('keeps a granted topic id in the set while another type id of it stays declared, and forgets it after the last', () => {
        const { router, grantedTopics } = createPolicyFixture({});
        router
            .defineTopic({
                topicId: 'room.feed',
                typeId: 'feed.v1',
                participation: 'granted',
                scope: 'room',
                serverProducerIds: []
            })
            .defineTopic({
                topicId: 'room.feed',
                typeId: 'feed.v2',
                participation: 'granted',
                scope: 'room',
                serverProducerIds: []
            });

        expect(router.removeTopic({ topicId: 'room.feed', typeId: 'feed.v1' })).toBe(true);
        expect(grantedTopics.has('room.feed')).toBe(true);

        expect(router.removeTopic({ topicId: 'room.feed', typeId: 'feed.v2' })).toBe(true);
        expect(grantedTopics.has('room.feed')).toBe(false);
        expect(router.getTopicPolicy().topics).toStrictEqual([]);
    });
});

describe('the WS ingress and the shared topic-policy rules over the advertised policy', () => {
    const messages: readonly (readonly [string, ALMessage])[] = [
        ['a live publication on an outbox topic', createLivePublication('live-stored', 'app.stored', 'a.v1')],
        ['a command on an outbox topic', createCommand('command-stored', 'app.stored', 'a.v1')],
        ['a live publication on a live-only topic', createLivePublication('live-live', 'app.live', 'a.v1')],
        ['a live publication a type-only proxy route stores', createLivePublication('live-move', 'app.live', 'move.v1')],
        [
            'a live publication a suppressing proxy route publishes live',
            createLivePublication('live-quiet', 'app.stored', 'quiet.v1')
        ],
        ['a live publication on an undeclared user topic', createLivePublication('live-implicit', 'app.implicit', 'a.v1')],
        ['a command with a type a granted topic does not declare', createCommand('granted-other', 'room.feed', 'other.v1')],
        ['a command on an undeclared non-user topic', createCommand('custom', 'custom.topic', 'a.v1')],
        [
            'a live publication on an outbox topic unicast to the server',
            toServerUnicast(createLivePublication('live-to-server', 'app.stored', 'a.v1'))
        ]
    ];

    it.each([true, false])('give one answer for every message, with implicit user topics %s', async (allowImplicitUserTopics) => {
        const fixture = createPolicyFixture({ allowImplicitUserTopics });
        declareTieTopics(fixture.router);
        const policy = fixture.router.getTopicPolicy();

        const answers = new Set<IngressAnswer>();
        for (const [name, message] of messages) {
            const answer = await readIngressAnswer(fixture, message);
            answers.add(answer);
            expect({ name, answer })
                .toEqual({ name, answer: computeAdvertisedAnswer(policy, message, fixture.router.serverPeerId) });
        }
        expect([...answers].toSorted()).toEqual(['admitted', 'live-on-outbox', 'unknown-topic']);
    });

    it.each([true, false])(
        'leave to the server alone, which owns them, a reserved topic and a granted publication that names no room, with implicit user topics %s',
        async (allowImplicitUserTopics) => {
            // The shared rules do not ask either: no client ingress reaches a reserved topic, and the page's dispatch
            // refuses a granted send that names no room by its own check.
            const fixture = createPolicyFixture({ allowImplicitUserTopics });
            declareTieTopics(fixture.router);
            const serverOwned: readonly (readonly [string, ALMessage, string])[] = [
                ['a command on the server topic', createCommand('server-command', 'rallar.room.authority', 'a.v1'), 'unauthorized'],
                [
                    'a live publication on the server topic',
                    createLivePublication('server-live', 'rallar.room.authority', 'a.v1'),
                    'unauthorized'
                ],
                ['a command on an undeclared reserved topic', createCommand('reserved', 'rallar.room.other', 'a.v1'), 'unauthorized'],
                ['a granted topic\'s command that names no room', createCommand('granted-world', 'app.granted', 'a.v1'), 'unsupported']
            ];

            for (const [name, message, reason] of serverOwned) {
                expect({ name, reason: await readIngressNackReason(fixture, message) }).toEqual({ name, reason });
            }
        }
    );

    it('answer each message by the declarations in force when it arrives, and the policy states the same', async () => {
        const fixture = createPolicyFixture({ allowImplicitUserTopics: false });
        const { router } = fixture;
        const answerLive = async (msgId: string, typeId = 'a.v1') => await readIngressAnswer(fixture, createLivePublication(msgId, 'app.later', typeId));

        expect(await answerLive('before-topic')).toBe('unknown-topic');
        router.defineTopic({ topicId: 'app.later', participation: 'members', fanout: 'live-only' });
        expect(await answerLive('after-topic')).toBe('admitted');
        const disposeProxy = router.proxy({ id: 'later-to-outbox', from: { typeId: 'move.v1' }, fanout: 'outbox' });
        expect(router.getTopicPolicy().proxyRoutes).toStrictEqual([
            { from: { typeId: 'move.v1' }, fanout: 'outbox', suppressDefaultFanout: false }
        ]);
        expect(await answerLive('after-proxy', 'move.v1')).toBe('live-on-outbox');
        expect(disposeProxy()).toBe(true);
        expect(await answerLive('after-dispose', 'move.v1')).toBe('admitted');
        expect(router.removeTopic({ topicId: 'app.later' })).toBe(true);
        expect(await answerLive('after-removal')).toBe('unknown-topic');
        expect(router.getTopicPolicy()).toMatchObject({ topics: [], proxyRoutes: [] });
    });
});

describe('the WS ingress and the shared payload-limit rule', () => {
    it('refuses a payload over its declared topic\'s limit, else over the router\'s own, as overloaded', async () => {
        const fixture = createPolicyFixture({ maxPayloadBytes: 6 });
        fixture.router
            .defineTopic({ topicId: 'app.small', participation: 'members', maxPayloadBytes: 4 })
            .defineTopic({ topicId: 'app.large', typeId: 'large.v1', participation: 'members', maxPayloadBytes: 8 });
        const messages = [
            ['app.small', 'a.v1', '"ab"'],
            ['app.small', 'a.v1', '"abc"'],
            ['app.large', 'large.v1', '"abcdef"'],
            ['app.large', 'large.v1', '"abcdefg"'],
            ['app.large', 'other.v1', '"abcd"'],
            ['app.large', 'other.v1', '"abcde"']
        ].map(([topicId, typeId, resource], index) => {
            const message = createCommand(`payload-${index}`, topicId, typeId);
            return { ...message, payload: { ...message.payload, resource } };
        });
        const answers = messages.map(async (message) => await readIngressNackReason(fixture, message));

        expect(await Promise.all(answers))
            .toEqual([undefined, 'overloaded', undefined, 'overloaded', undefined, 'overloaded']);
        // The advertised policy states the declared limits and the router's own, so a page's answer is the server's.
        const policy = fixture.router.getTopicPolicy();
        expect(messages.map((message) => isRallarServerWsOversizedPayload(policy, message)))
            .toEqual([false, true, false, true, false, true]);
    });

    it('refuses a payload over the router\'s own limit on an undeclared topic, and the advertised policy answers the same', async () => {
        const fixture = createPolicyFixture({ maxPayloadBytes: 1_024 });
        const command = createCommand('payload-over-router', 'app.undeclared', 'a.v1');
        const message = { ...command, payload: { ...command.payload, resource: JSON.stringify('x'.repeat(1_998)) } };

        expect(await readIngressNackReason(fixture, message)).toBe('overloaded');
        expect(isRallarServerWsOversizedPayload(fixture.router.getTopicPolicy(), message)).toBe(true);
    });
});

function declareTieTopics(router: RallarServerWsRouter): void {
    router
        .defineTopic({ topicId: 'app.stored', participation: 'members', fanout: 'outbox' })
        .defineTopic({ topicId: 'app.live', participation: 'members', fanout: 'live-only' })
        .defineTopic({
            topicId: 'room.feed',
            typeId: 'feed.v1',
            participation: 'granted',
            scope: 'room',
            serverProducerIds: []
        })
        .defineTopic({ topicId: 'app.granted', participation: 'granted', scope: 'room', serverProducerIds: [] })
        .defineTopic({
            topicId: 'rallar.room.authority',
            participation: 'server',
            scope: 'room',
            fanout: 'live-only',
            serverProducerIds: ['authority']
        });
    router.proxy({ id: 'moves-to-outbox', from: { typeId: 'move.v1' }, fanout: 'outbox' });
    router.proxy({
        id: 'quiet-live',
        from: { topicId: 'app.stored', typeId: 'quiet.v1' },
        fanout: 'live-only',
        suppressDefaultFanout: true,
        targets: () => ({ mode: 'unicast', toPeerId: 'receiver' })
    });
}

function computeAdvertisedAnswer(
    policy: RallarServerWsTopicPolicy,
    message: ALMessage,
    serverPeerId: string
): IngressAnswer {
    if (!isRallarServerWsCarriedTopic(policy, message)) {
        return 'unknown-topic';
    }
    return isRallarServerWsRefusedLivePublication(policy, message, serverPeerId) ? 'live-on-outbox' : 'admitted';
}

/** The server's answer: admitted, or the NACK reason its refusal names (`no-route` for an unknown topic). */
async function readIngressAnswer(fixture: PolicyFixture, message: ALMessage): Promise<IngressAnswer> {
    const reason = await readIngressNackReason(fixture, message);
    if (reason === undefined) {
        return 'admitted';
    }
    return reason === 'unsupported' ? 'live-on-outbox' : reason === 'no-route' ? 'unknown-topic' : `nack ${reason}`;
}

/** The NACK reason of the server's refusal; `undefined` when it admits the message. */
async function readIngressNackReason(fixture: PolicyFixture, message: ALMessage): Promise<string | undefined> {
    const accepted = await fixture.service.acceptIncomingMessage(message, 'origin');
    if (accepted.right) {
        return undefined;
    }
    await expect.poll(() => readNackReason(fixture.origin, message.id.msgId)).toBeDefined();
    return readNackReason(fixture.origin, message.id.msgId);
}

function readNackReason(socket: TestWebSocket, msgId: string): string | undefined {
    return socket.sent.map(decodePersistedALMessage).flatMap((sent) => {
        const control = parseALControlMessage(sent);
        return control?.type === 'nack' && control.payload.msgId === msgId ? [control.payload.reason] : [];
    })[0];
}

function createPolicyFixture(
    options: Pick<RallarServerWsRouterOptions, 'defaultFanout' | 'allowImplicitUserTopics' | 'maxPayloadBytes'>
): PolicyFixture {
    const socketServer = new JsonWebSocketServer();
    const sockets = { origin: new TestWebSocket('ws://origin'), receiver: new TestWebSocket('ws://receiver') };
    for (const [sessionId, socket] of Object.entries(sockets)) {
        socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: sessionId, socket }));
    }
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage })
            .workQueue,
        socket: socketServer,
        name: 'server-1',
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => Object.keys(sockets).map((peerId) => ({ peerId, connectionId: peerId }))
        }
    });
    onTestFinished(() => service.dispose());
    const grantedTopics = new WsGrantedTopicSet();
    const router = new RallarServerWsRouter(service, { ...options, grantedTopics, fastMessages: NO_FAST_MESSAGES }).install();
    return { service, router, origin: sockets.origin, grantedTopics };
}

/** The wire signature of a live channel's send: best-effort, no receipt, volatile and latest-wins. */
function createLivePublication(msgId: string, topicId: string, typeId: string): ALMessage {
    return {
        ...createWorldSend(msgId, topicId, typeId),
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins' } }
    };
}

function createCommand(msgId: string, topicId: string, typeId: string): ALMessage {
    return { ...createWorldSend(msgId, topicId, typeId), delivery: { reliability: 'at-least-once', ack: 'none' } };
}

function createWorldSend(msgId: string, topicId: string, typeId: string): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'origin',
        route: newALRoute(topicId, 'world', msgId),
        scope: 'world',
        typeId,
        resource: {}
    });
    return { ...base, id: { ...base.id, msgId } };
}

function toServerUnicast(message: ALMessage): ALMessage {
    return { ...message, targets: { mode: 'unicast', toPeerId: 'server-1' } };
}
