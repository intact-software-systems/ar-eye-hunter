import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import type { LiveWsNotice, LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import type { RallarServerWsRoomAuthorizer } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { toTestALIdOfSender } from '../../../../shared/to-test-al-id-of-sender.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { createGroupSnapshot } from '../../group-state/snapshot/group-state-snapshot-test-fixtures.ts';

const SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

describe('Rallar server WS live cluster publication', () => {
    it('publishes once from a socketless owner and sends on the remote socket owner', async () => {
        const subscribers: Array<(notice: LiveWsNotice) => Promise<void> | void> = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                for (const subscriber of subscribers) {
                    await subscriber(notice);
                }
            },
            subscribe: async (_channel, onNotice) => {
                subscribers.push(onNotice);
            }
        };
        const sent: string[] = [];
        await installLiveWsNoticeSubscriber({
            transport,
            channel: 'ws-channel',
            publisherId: 'server-b',
            nowMs: () => 100,
            inboundStores: [],
            resolveBroadRecipientSessionIds: () => ['remote-session'],
            filterEligibleRecipientSessionIds: (ids) => ids,
            sendToTargetsWithResult: ({ message, recipientSessionIds }) => {
                sent.push(`${message.id.msgId}:${recipientSessionIds.join(',')}`);
            }
        });
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: { text: 'hello' }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('cluster-published');
        expect(result.sentCount).toBeUndefined();
        expect(sent).toEqual([`${message.id.msgId}:remote-session`]);
    });

    it.each(['all', 'world'] as const)(
        'does not locally send a %s notice to an open socket without current authentication',
        async (targetMode) => {
            const socket = new JsonWebSocketServer();
            const native = new TestWebSocket('ws://stale');
            native.open();
            attachTestWebSocket(socket, new ConnectionContext({ id: 'stale-session', socket: native }));
            const service = createDefaultWsQueueBoxServerService({
                inboundVolatileStores: undefined,
                outbox: new InMemoryQueueBox(new Map()),
                socket,
                name: 'server-a',
                readAuthenticatedConnectionScope: () => undefined,
                targetResolver: {
                    requiresFrozenAudience: () => false,
                    resolveBroadcastRecipients: () => [{ peerId: 'stale-session', connectionId: 'stale-session' }]
                }
            });
            onTestFinished(() => service.dispose());
            let notices = 0;
            const router = new RallarServerWsRouter(service, {
                grantedTopics: new WsGrantedTopicSet(),
                fastMessages: NO_FAST_MESSAGES,
                nowEpochMs: () => 100,
                livePublication: {
                    transport: {
                        publish: async () => {
                            notices += 1;
                        },
                        subscribe: async () => {}
                    },
                    channel: 'ws-channel',
                    publisherId: 'server-a',
                    decideDelivery: deliverToOpenSocket
                }
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'server-a',
                    route: newALRoute('app.live', 'message', targetMode),
                    scope: targetMode,
                    typeId: 'app.live.v1',
                    resource: {}
                }
            );

            const result = await router.publish({
                message,
                fanout: 'live-only',
                ...(targetMode === 'world' ? { scope: { applicationId: 'app-1', workspaceId: 'workspace-1' } } : {})
            });

            expect(result.status).toBe('cluster-published');
            expect(notices).toBe(1);
            expect(native.sent).toEqual([]);
        }
    );

    it('publishes an explicit live-only message whose QoS asks for durable work as one notice', async () => {
        const notices: LiveWsNotice[] = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                notices.push(notice);
            },
            subscribe: async () => {}
        };
        const outbox = new InMemoryQueueBox(new Map());
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        const base = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.durable', 'message', 'all'),
                scope: 'all',
                typeId: 'app.durable.v1',
                resource: { text: 'hello' }
            }
        );
        const message = {
            ...base,
            qos: { delivery: { algo: 'at-least-once' as const }, durability: { algo: 'local-outbox' as const } }
        };

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result).toMatchObject({ fanout: 'live-only', status: 'cluster-published' });
        expect(result.reason).toBeUndefined();
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatchObject({ delivery: 'inline', message: { id: message.id, qos: message.qos } });
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('reports a failed cluster publication instead of remote success', async () => {
        const transport: LiveWsNoticeTransport = {
            publish: async () => {
                throw new Error('notify failed');
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: { text: 'hello' }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('failed');
        expect(result.reason).toContain('notify failed');
    });

    it('reports failed admitted live publication without retrying the best-effort notice', async () => {
        let attempts = 0;
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            defaultFanout: 'live-only',
            livePublication: {
                transport: {
                    publish: async () => {
                        attempts += 1;
                        throw new Error('notify unavailable');
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => error.mockRestore());
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        await expect(router.route(message)).resolves.toBeUndefined();

        expect(attempts).toBe(1);
        expect(error).toHaveBeenCalledWith(
            `Rallar server WS admitted publication failed for ${message.route.topicId} (${message.id.msgId}): notify unavailable`
        );
    });

    it('reports failed proxy live publication without retrying the best-effort notice', async () => {
        let attempts = 0;
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            defaultFanout: 'none',
            livePublication: {
                transport: {
                    publish: async () => {
                        attempts += 1;
                        throw new Error('proxy notify unavailable');
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        router.proxy({
            from: { topicId: 'app.source' },
            transform: (message) => ({
                ...message.raw,
                route: newALRoute('app.final', 'message', 'all'),
                payload: { typeId: 'app.final.v1', resource: '{}' }
            }),
            fanout: 'live-only',
            suppressDefaultFanout: true
        });
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => error.mockRestore());
        const source = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: newALRoute('app.source', 'message', 'all'),
                scope: 'all',
                typeId: 'app.source.v1',
                resource: {}
            }
        );

        await expect(router.route(source)).resolves.toBeUndefined();

        expect(attempts).toBe(1);
        expect(error).toHaveBeenCalledWith(
            `Rallar server WS proxy publication failed for app.final (${source.id.msgId}): proxy notify unavailable`
        );
    });

    it('reports successful publication with a local failure diagnostic after the notice was published', async () => {
        let notices = 0;
        const transport: LiveWsNoticeTransport = {
            publish: async () => {
                notices += 1;
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        vi.spyOn(service, 'sendToTargetsWithResult').mockImplementation(() => {
            throw new Error('local socket diagnostics failed');
        });
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(notices).toBe(1);
        expect(result.status).toBe('cluster-published');
        expect(result.reason).toContain('local socket diagnostics failed');
    });

    it('retains normal local socket failure details after successful cluster publication', async () => {
        class FailingWebSocket extends TestWebSocket {
            override send(): number {
                throw new Error('socket send failed');
            }
        }
        const socket = new JsonWebSocketServer();
        const native = new FailingWebSocket('ws://local');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'local-session', socket: native }));
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            name: 'server-a',
            readAuthenticatedConnectionScope: () => ({
                scope: { applicationId: 'app', workspaceId: 'space' },
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolveBroadcastRecipients: () => [{ peerId: 'local-session', connectionId: 'local-session' }]
            }
        });
        onTestFinished(() => service.dispose());
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => error.mockRestore());
        let notices = 0;
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: {
                transport: {
                    publish: async () => {
                        notices += 1;
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(notices).toBe(1);
        expect(result.status).toBe('cluster-published');
        expect(result.sentCount).toBeUndefined();
        expect(result.reason).toContain('1/1 local recipients');
        expect(result.reason).toContain('socket send failed');
    });

    it('does not publish an already expired final message', async () => {
        let notices = 0;
        const transport: LiveWsNoticeTransport = {
            publish: async () => {
                notices += 1;
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        const base = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        const result = await router.publish({
            message: { ...base, constraints: { expiresAtMs: 100 } },
            fanout: 'live-only'
        });

        expect(result.status).toBe('expired');
        expect(notices).toBe(0);
    });

    it('does not locally send after transport returns past a provider-only notice deadline', async () => {
        let nowMs = 100;
        const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        onTestFinished(() => dateNow.mockRestore());
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://local');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'local-session', socket: native }));
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            name: 'server-a',
            qosProvider: {
                defaultsForMessage: () => ({ expiry: { algo: 'expires-at', opts: { expiresAtMs: 200 } } })
            },
            readAuthenticatedConnectionScope: () => ({
                scope: { applicationId: 'app', workspaceId: 'space' },
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolveBroadcastRecipients: () => [{ peerId: 'local-session', connectionId: 'local-session' }]
            }
        });
        onTestFinished(() => service.dispose());
        const notices: LiveWsNotice[] = [];
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => nowMs,
            livePublication: {
                transport: {
                    publish: async (notice) => {
                        notices.push(notice);
                        nowMs = 201;
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('cluster-published');
        expect(notices).toHaveLength(1);
        expect(notices[0]?.expiresAtMs).toBe(200);
        expect(native.sent).toEqual([]);
    });

    it('publishes the final transformed proxy message without invoking its receiver handler', async () => {
        let receiver: ((notice: LiveWsNotice) => Promise<void> | void) | undefined;
        const sent: string[] = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                await receiver?.(notice);
            },
            subscribe: async (_channel, onNotice) => {
                receiver = onNotice;
            }
        };
        await installLiveWsNoticeSubscriber({
            transport,
            channel: 'ws-channel',
            publisherId: 'server-b',
            nowMs: () => 100,
            inboundStores: [],
            resolveBroadRecipientSessionIds: () => ['remote-session'],
            filterEligibleRecipientSessionIds: (ids) => ids,
            sendToTargetsWithResult: ({ message }) => {
                sent.push(message.route.topicId);
            }
        });
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            defaultFanout: 'none',
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        let finalHandlerRuns = 0;
        router.on({ topicId: 'app.final' }, () => {
            finalHandlerRuns += 1;
        });
        router.proxy({
            from: { topicId: 'app.source' },
            transform: (message) => ({
                ...message.raw,
                route: newALRoute('app.final', 'message', 'all'),
                payload: { typeId: 'app.final.v1', resource: '{}' }
            }),
            fanout: 'live-only',
            suppressDefaultFanout: true
        });
        const source = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: newALRoute('app.source', 'message', 'all'),
                scope: 'all',
                typeId: 'app.source.v1',
                resource: {}
            }
        );

        await router.route(source);

        expect(sent).toEqual(['app.final']);
        expect(finalHandlerRuns).toBe(0);
    });

    it('freezes the principal recipient IDs in a scoped inline notice', async () => {
        const notices: LiveWsNotice[] = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                notices.push(notice);
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: {
                transport,
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket,
                readPrincipalSessionIds: async () => ['remote-session']
            }
        });
        const principalRef = { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'alice' };
        const base = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server-a',
            route: newALRoute('app.alert', 'message', 'all'),
            scope: 'all',
            typeId: 'app.alert.v1',
            resource: {}
        });
        const message = { ...base, targets: { mode: 'broadcast' as const, scope: 'principal' as const, principalRef } };

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('cluster-published');
        expect(notices).toMatchObject([{
            scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            audience: { mode: 'principal', principalRef, recipientSessionIds: ['remote-session'] }
        }]);
    });

    it('publishes a world notice with the scope it reaches and sends it here to the live connections of that scope alone', async () => {
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(notices);
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server-a',
            route: newALRoute('app.live', 'message', 'world'),
            scope: 'world',
            typeId: 'app.live.v1',
            resource: {}
        });

        const result = await fixture.router.publish({ message, fanout: 'live-only', scope: SCOPE });

        expect(result.status).toBe('cluster-published');
        expect(notices).toMatchObject([{ scope: SCOPE, audience: { mode: 'broad', targetMode: 'world' } }]);
        expect(fixture.sockets.get('in-scope')!.sent).toHaveLength(1);
        expect(fixture.sockets.get('foreign')!.sent).toEqual([]);
    });

    const UNICAST_SIZES = [{ size: 'small', text: 'hello' }, { size: 'large', text: 'x'.repeat(9_000) }] as const;

    it.each(UNICAST_SIZES)('writes a $size server unicast to its addressee\'s connection here and publishes no notice', async ({ text }) => {
        const notices: LiveWsNotice[] = [];
        const asked: (string | undefined)[] = [];
        const fixture = createScopedSocketsFixture(notices, undefined, (connection) => {
            asked.push(connection?.id);
            return 'write';
        });
        const message = createServerUnicast('in-scope', text);

        const result = await fixture.router.publish({ message, fanout: 'live-only', scope: SCOPE });

        expect(result).toMatchObject({ status: 'sent-live', sentCount: 1 });
        expect(asked).toEqual(['in-scope']);
        expect(notices).toEqual([]);
        expect(fixture.sockets.get('in-scope')!.sent).toHaveLength(1);
        expect(fixture.sockets.get('foreign')!.sent).toEqual([]);
    });

    it.each(UNICAST_SIZES)(
        'publishes one notice for a $size server unicast whose socket here is not its session\'s connection, and writes that socket nothing',
        async ({ text }) => {
            const notices: LiveWsNotice[] = [];
            const fixture = createScopedSocketsFixture(notices, undefined, () => 'not-here');
            const message = createServerUnicast('in-scope', text);

            const result = await fixture.router.publish({ message, fanout: 'live-only', scope: SCOPE });

            expect(result.status).toBe('cluster-published');
            expect(result.reason).toBeUndefined();
            expect(notices).toMatchObject([{ delivery: 'inline', scope: SCOPE, audience: { mode: 'peer', recipientSessionIds: ['in-scope'] } }]);
            expect(fixture.sockets.get('in-scope')!.sent).toEqual([]);
        }
    );

    it.each(UNICAST_SIZES)(
        'neither writes nor publishes a $size server unicast for a connection here while this process\'s lease is not valid',
        async ({ text }) => {
            const notices: LiveWsNotice[] = [];
            const fixture = createScopedSocketsFixture(notices, undefined, () => 'refuse');

            const result = await fixture.router.publish({ message: createServerUnicast('in-scope', text), fanout: 'live-only', scope: SCOPE });

            expect(result).toMatchObject({ status: 'no-recipients', entries: [] });
            expect(notices).toEqual([]);
            expect(fixture.sockets.get('in-scope')!.sent).toEqual([]);
        }
    );

    it.each(UNICAST_SIZES)('publishes one notice for a $size server unicast whose addressee is not connected here', async ({ text }) => {
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(notices);
        const message = createServerUnicast('remote-session', text);

        const result = await fixture.router.publish({ message, fanout: 'live-only', scope: SCOPE });

        expect(result.status).toBe('cluster-published');
        expect(result.reason).toBeUndefined();
        expect(notices).toMatchObject([{ delivery: 'inline', scope: SCOPE, audience: { mode: 'peer', recipientSessionIds: ['remote-session'] } }]);
        expect(fixture.sockets.get('in-scope')!.sent).toEqual([]);
        expect(fixture.sockets.get('foreign')!.sent).toEqual([]);
    });

    it.each(UNICAST_SIZES)('publishes one notice for a $size server unicast whose socket here is not authorized for the scope', async ({ text }) => {
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(notices);
        const message = createServerUnicast('foreign', text);

        const result = await fixture.router.publish({ message, fanout: 'live-only', scope: SCOPE });

        expect(result.status).toBe('cluster-published');
        expect(notices).toMatchObject([{ delivery: 'inline', audience: { mode: 'peer', recipientSessionIds: ['foreign'] } }]);
        expect(fixture.sockets.get('foreign')!.sent).toEqual([]);
    });

    it.each([70_000, 300_000])(
        'fails a server unicast of %i characters to its addressee here, writing and publishing nothing',
        async (characters) => {
            const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
            onTestFinished(() => errors.mockRestore());
            const notices: LiveWsNotice[] = [];
            const fixture = createScopedSocketsFixture(notices);

            const result = await fixture.router.publish({
                message: createServerUnicast('in-scope', 'x'.repeat(characters)),
                fanout: 'live-only',
                scope: SCOPE
            });

            expect(result.status).toBe('failed');
            expect(notices).toEqual([]);
            expect(fixture.sockets.get('in-scope')!.sent).toEqual([]);
        }
    );

    it.each(
        [
            { delivery: 'write', route: 'holds its connection', noticeCount: 1, noticesAtWrite: [1] },
            { delivery: 'not-here', route: 'holds a socket that is not its connection', noticeCount: 1, noticesAtWrite: [] },
            { delivery: 'refuse', route: 'has no valid lease', noticeCount: 0, noticesAtWrite: [] }
        ] as const
    )(
        'for a client\'s unicast whose addressee\'s process $route, publishes $noticeCount notice and writes here after it: $noticesAtWrite',
        async ({ delivery, noticeCount, noticesAtWrite }) => {
            const notices: LiveWsNotice[] = [];
            const fixture = createScopedSocketsFixture(notices, undefined, () => delivery);
            const socket = fixture.sockets.get('in-scope')!;
            const send = socket.send.bind(socket);
            const written: number[] = [];
            socket.send = (frame) => {
                written.push(notices.length);
                return send(frame);
            };
            const base = createServerUnicast('in-scope', 'hello');
            const message = { ...base, id: toTestALIdOfSender(base.id, 'sender') };

            await fixture.router.route(message, { kind: 'ws-client', peerId: 'sender', authenticatedScope: SCOPE });

            expect(notices).toHaveLength(noticeCount);
            expect(notices.map((notice) => notice.delivery === 'inline' && notice.audience)).toEqual(
                Array.from({ length: noticeCount }, () => ({ mode: 'peer', recipientSessionIds: ['in-scope'] }))
            );
            expect(written).toEqual(noticesAtWrite);
        }
    );

    it.each(
        [
            { before: 'write', after: 'refuse', written: [] },
            { before: 'write', after: 'not-here', written: [] },
            { before: 'not-here', after: 'write', written: [1] }
        ] as const
    )(
        'for a client\'s unicast whose route answers $before before its notice and $after after it, writes here by the later answer: $written',
        async ({ before, after, written: expected }) => {
            const notices: LiveWsNotice[] = [];
            const fixture = createScopedSocketsFixture(notices, undefined, () => notices.length === 0 ? before : after);
            const socket = fixture.sockets.get('in-scope')!;
            const send = socket.send.bind(socket);
            const written: number[] = [];
            socket.send = (frame) => {
                written.push(notices.length);
                return send(frame);
            };
            const base = createServerUnicast('in-scope', 'hello');
            const message = { ...base, id: toTestALIdOfSender(base.id, 'sender') };

            await fixture.router.route(message, { kind: 'ws-client', peerId: 'sender', authenticatedScope: SCOPE });

            expect(notices).toHaveLength(1);
            expect(written).toEqual(expected);
        }
    );

    it('publishes a server unicast whose write to its addressee here fails and reports the local failure', async () => {
        const notices: LiveWsNotice[] = [];
        const router = createFailingLocalWriteRouter(async (notice) => {
            notices.push(notice);
        });

        const result = await router.publish({ message: createServerUnicast('local-session', 'hello'), fanout: 'live-only', scope: SCOPE });

        expect(result.status).toBe('cluster-published');
        expect(result.reason).toContain('Local WS send failed before publication: 1/1 local recipients');
        expect(result.reason).toContain('socket send failed');
        expect(notices).toMatchObject([{ audience: { mode: 'peer', recipientSessionIds: ['local-session'] } }]);
    });

    it('fails a server unicast whose write here and whose publication both fail, naming both', async () => {
        const router = createFailingLocalWriteRouter(async () => {
            throw new Error('notify unavailable');
        });

        const result = await router.publish({ message: createServerUnicast('local-session', 'hello'), fanout: 'live-only', scope: SCOPE });

        expect(result.status).toBe('failed');
        expect(result.reason).toContain('notify unavailable');
        expect(result.reason).toContain('socket send failed');
    });

    it('reports a server unicast whose write here finds it past its deadline as expired and publishes nothing', async () => {
        const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => 201);
        onTestFinished(() => dateNow.mockRestore());
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(notices);
        const base = createServerUnicast('in-scope', 'hello');

        const result = await fixture.router.publish({
            message: { ...base, constraints: { expiresAtMs: 200 } },
            fanout: 'live-only',
            scope: SCOPE
        });

        expect(result.status).toBe('expired');
        expect(notices).toEqual([]);
        expect(fixture.sockets.get('in-scope')!.sent).toEqual([]);
    });

    it('fails a server principal publication whose notice exceeds 256 KiB and publishes nothing', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(() => errors.mockRestore());
        const notices: LiveWsNotice[] = [];
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: {
                transport: {
                    publish: async (notice) => {
                        notices.push(notice);
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket,
                readPrincipalSessionIds: async () => Array.from({ length: 15_000 }, (_, index) => `session-${String(index).padStart(6, '0')}`)
            }
        });
        const principalRef = { ...SCOPE, principalId: 'alice' };
        const base = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server-a',
            route: newALRoute('app.alert', 'message', 'all'),
            scope: 'all',
            typeId: 'app.alert.v1',
            resource: { text: 'x'.repeat(10_000) }
        });
        const message = { ...base, targets: { mode: 'broadcast' as const, scope: 'principal' as const, principalRef } };

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result).toMatchObject({ status: 'failed', reason: expect.stringContaining('oversized') });
        expect(notices).toEqual([]);
    });

    it.each(['live-only', 'outbox', 'none'] as const)('fails a %s world publication that names no scope and publishes nothing', async (fanout) => {
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(notices);
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server-a',
            route: newALRoute('app.live', 'message', 'world'),
            scope: 'world',
            typeId: 'app.live.v1',
            resource: {}
        });

        const result = await fixture.router.publish({ message, fanout });

        expect(result).toMatchObject({
            status: 'failed',
            reason: 'A world publication requires the application and workspace scope it reaches'
        });
        expect(notices).toEqual([]);
        expect(fixture.sockets.get('in-scope')!.sent).toEqual([]);
    });

    it('publishes an admitted principal broadcast in a room as a room notice naming the room sessions of that principal', async () => {
        const base = createGroupSnapshot(2, ['bob-session', 'carol-1', 'carol-2']);
        const snapshot = {
            ...base,
            activeSessions: base.activeSessions.map((session) => session.sessionId === 'carol-2' ? { ...session, principalId: 'principal-carol-1' } : session)
        };
        const groupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: snapshot.group.groupId };
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(
            notices,
            createGroupRoomWsAuthorizer({
                readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
                readGroupSnapshot: () => snapshot,
                readPreActivationAppData: () => 'allowed',
                nowEpochMs: () => 100
            })
        );
        const roomMessage = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'bob-session',
            route: newALRoute('room.match', groupRef.groupId, 'tick-1'),
            scope: 'room',
            typeId: 'room.match.v1',
            resource: {},
            options: {
                groupRef
            }
        });
        const principalRef = { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'principal-carol-1' };
        const message = { ...roomMessage, targets: { mode: 'broadcast' as const, scope: 'principal' as const, groupRef, principalRef } };

        await fixture.router.route(message, { kind: 'ws-client', peerId: 'bob-session', authenticatedScope: SCOPE });

        expect(notices).toMatchObject([{
            scope: SCOPE,
            audience: { mode: 'room', groupRef, recipientSessionIds: ['carol-1', 'carol-2'] }
        }]);
    });

    it('publishes an admitted group-leader room send as a room notice naming the director session alone', async () => {
        const base = createGroupSnapshot(2, ['bob-session', 'carol-1', 'dave-session']);
        const appointment = createRallarGroupDirectorAppointment({ session: { clientId: 'principal-carol-1', sessionId: 'carol-1' }, now: 1 });
        const snapshot = { ...base, group: { ...base.group, metadata: mergeRallarGroupDirectorMetadata(base.group.metadata, appointment) } };
        const groupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: snapshot.group.groupId };
        const notices: LiveWsNotice[] = [];
        const fixture = createScopedSocketsFixture(
            notices,
            createGroupRoomWsAuthorizer({
                readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
                readGroupSnapshot: () => snapshot,
                readPreActivationAppData: () => 'allowed',
                nowEpochMs: () => 100
            })
        );
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'bob-session',
            route: newALRoute('room.match', groupRef.groupId, 'intent-1'),
            scope: 'room',
            typeId: 'room.match.v1',
            resource: {},
            options: {
                groupRef,
                reliability: 'at-least-once',
                ack: 'group-leader'
            }
        });

        await fixture.router.route(message, { kind: 'ws-client', peerId: 'bob-session', authenticatedScope: SCOPE });

        expect(notices).toMatchObject([{
            scope: SCOPE,
            audience: { mode: 'room', groupRef, recipientSessionIds: ['carol-1'] }
        }]);
    });

    it.each(
        [
            { audience: 'room', recipients: ['carol-1', 'carol-2', 'dave-session'] },
            { audience: 'principal', recipients: ['carol-1', 'carol-2'] },
            { audience: 'leader', recipients: ['carol-1'] }
        ] as const
    )(
        'keys an admitted 9 KB $audience send in a room to its canonical inbound row and delivers it to that room audience here and on another server',
        async ({ audience, recipients }) => {
            const fixture = await createRoomClusterFixture();
            const roomMessage = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'bob-session',
                    route: newALRoute('room.match', fixture.groupRef.groupId, 'tick-1'),
                    scope: 'room',
                    typeId: 'room.match.v1',
                    resource: { resource: 'x'.repeat(9_000) },
                    options: { groupRef: fixture.groupRef }
                }
            );
            const principalRef = { ...SCOPE, principalId: 'principal-carol-1' };
            const message = {
                room: roomMessage,
                principal: { ...roomMessage, targets: { mode: 'broadcast' as const, scope: 'principal' as const, groupRef: fixture.groupRef, principalRef } },
                leader: { ...roomMessage, delivery: { reliability: 'at-least-once' as const, ack: 'group-leader' as const } }
            }[audience];
            fixture.canonical.set(message.id.msgId, { message, groupRecipientPeerIds: recipients });

            await fixture.router.route(message, {
                kind: 'ws-client',
                peerId: 'bob-session',
                authenticatedScope: SCOPE,
                groupRecipientPeerIds: [...recipients]
            });

            expect(fixture.notices).toMatchObject([{
                delivery: 'inbound-key',
                audienceMode: 'room',
                inbound: { reference: { senderId: 'bob-session', msgId: message.id.msgId } }
            }]);
            expect(fixture.sockets.get('carol-1')!.sent).toHaveLength(1);
            expect(fixture.sockets.get('dave-session')!.sent).toHaveLength(audience === 'room' ? 1 : 0);
            expect(fixture.remoteSent).toEqual([recipients]);
        }
    );

    it('freezes a trusted server room audience before remote publication', async () => {
        const snapshot = createGroupSnapshot(2, ['remote-session']);
        const groupRef = {
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId
        };
        const notices: LiveWsNotice[] = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                notices.push(notice);
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            readServerPublishAudience: async ({ message }) =>
                Either.ofRight({
                    targets: message.targets!,
                    sessions: snapshot.activeSessions,
                    snapshotVersion: 2,
                    recipientConnectionGenerationIds: {}
                }),
            livePublication: {
                transport,
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', groupRef.groupId),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('cluster-published');
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatchObject({
            scope: { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId },
            audience: { mode: 'room', groupRef, recipientSessionIds: ['remote-session'] }
        });
    });

    it('keeps a local server room send inside the frozen scope after a session reconnects elsewhere', async () => {
        const snapshot = createGroupSnapshot(2, ['room-session', 'reconnected-session']);
        const groupRef = {
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId
        };
        const socket = new JsonWebSocketServer();
        const roomSocket = new TestWebSocket('ws://room');
        const reconnectedSocket = new TestWebSocket('ws://other-workspace');
        roomSocket.open();
        reconnectedSocket.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'room-session', socket: roomSocket }));
        attachTestWebSocket(socket, new ConnectionContext({ id: 'reconnected-session', socket: reconnectedSocket }));
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            name: 'server-a',
            readAuthenticatedConnectionScope: (connection) => ({
                scope: {
                    applicationId: groupRef.applicationId,
                    workspaceId: connection.id === 'room-session' ? groupRef.workspaceId : 'other-workspace'
                },
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolveBroadcastRecipients: () => [
                    { peerId: 'room-session', connectionId: 'room-session' },
                    { peerId: 'reconnected-session', connectionId: 'reconnected-session' }
                ]
            }
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            readServerPublishAudience: async ({ message }) =>
                Either.ofRight({
                    targets: message.targets!,
                    sessions: snapshot.activeSessions,
                    snapshotVersion: 2,
                    recipientConnectionGenerationIds: {}
                })
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', groupRef.groupId),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('sent-live');
        expect(roomSocket.sent).toHaveLength(1);
        expect(reconnectedSocket.sent).toEqual([]);
    });

    it('does not send the locally frozen room ID to a same-ID connection in another workspace', async () => {
        const snapshot = createGroupSnapshot(2, ['local-session']);
        const groupRef = {
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId
        };
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://local');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'local-session', socket: native }));
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            name: 'server-a',
            readAuthenticatedConnectionScope: () => ({
                scope: { applicationId: groupRef.applicationId, workspaceId: 'other' },
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            })
        });
        onTestFinished(() => service.dispose());
        let notices = 0;
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            readServerPublishAudience: async ({ message }) =>
                Either.ofRight({
                    targets: message.targets!,
                    sessions: snapshot.activeSessions,
                    snapshotVersion: 2,
                    recipientConnectionGenerationIds: {}
                }),
            livePublication: {
                transport: {
                    publish: async () => {
                        notices += 1;
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', groupRef.groupId),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('cluster-published');
        expect(notices).toBe(1);
        expect(native.sent).toEqual([]);
    });

    it('rechecks the connection generation after recipient resolution and before socket send', async () => {
        const socket = new JsonWebSocketServer();
        const oldNative = new TestWebSocket('ws://old');
        const newNative = new TestWebSocket('ws://new');
        oldNative.open();
        newNative.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'same-session', socket: oldNative, generationId: 'old' }));
        const scope = { applicationId: 'app', workspaceId: 'space' };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            name: 'server-a',
            readAuthenticatedConnectionScope: () => ({ scope, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolveBroadcastRecipients: () => [{ peerId: 'same-session', connectionId: 'same-session' }]
            }
        });
        onTestFinished(() => service.dispose());
        const originalEncode = socket.encode.bind(socket);
        vi.spyOn(socket, 'encode').mockImplementation((message) => {
            attachTestWebSocket(socket, new ConnectionContext({ id: 'same-session', socket: newNative, generationId: 'new' }));
            return originalEncode(message);
        });
        let notices = 0;
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: {
                transport: {
                    publish: async () => {
                        notices += 1;
                    },
                    subscribe: async () => {}
                },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('cluster-published');
        expect(notices).toBe(1);
        expect(oldNative.sent).toEqual([]);
        expect(newNative.sent).toEqual([]);
    });

    it('checks the current authenticated principal before a fixed local session send', () => {
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://principal');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'principal-session', socket: native }));
        const scope = { applicationId: 'app', workspaceId: 'space' };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket,
            name: 'server-a',
            readAuthenticatedConnectionScope: () => ({
                scope,
                principalId: 'other-principal',
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            })
        });
        onTestFinished(() => service.dispose());
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-a',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            }
        );

        service.sendToTargetsWithResult({
            message,
            sentPositions: null,
            recipientSessionIds: ['principal-session'],
            recipientScope: scope,
            recipientPrincipalId: 'intended-principal',
            requireAuthenticatedRecipient: true
        });

        expect(native.sent).toEqual([]);
    });

    it('refuses durable room work with only a bare room ID and no full group reference', async () => {
        const outbox = new InMemoryQueueBox(new Map());
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            livePublication: {
                transport: { publish: async () => {}, subscribe: async () => {} },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const base = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', 'room-1'),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 }
            }
        );
        const message = {
            ...base,
            qos: { durability: { algo: 'local-outbox' as const }, ack: { algo: 'hop' as const } }
        };

        const result = await router.publish({ message, fanout: 'outbox' });

        expect(result.status).toBe('failed');
        expect(result.reason).toContain('full group reference');
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('returns a failed public result when the room audience reader rejects', async () => {
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            readServerPublishAudience: async () => {
                throw new TypeError('snapshot unavailable');
            },
            livePublication: {
                transport: { publish: async () => {}, subscribe: async () => {} },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', 'room-1'),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef: { applicationId: 'app', workspaceId: 'space', groupId: 'room-1' } }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('failed');
        expect(result.reason).toContain('snapshot unavailable');
    });

    it('refuses a room publication when the supplied audience belongs to different final targets', async () => {
        const snapshot = createGroupSnapshot(2, ['remote-session']);
        const groupRef = {
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId
        };
        const notices: LiveWsNotice[] = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                notices.push(notice);
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            readServerPublishAudience: async ({ message }) =>
                Either.ofRight({
                    targets: { ...message.targets!, exceptPeerIds: ['different'] },
                    sessions: snapshot.activeSessions,
                    snapshotVersion: 2,
                    recipientConnectionGenerationIds: {}
                }),
            livePublication: {
                transport,
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', groupRef.groupId),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef }
            }
        );

        const result = await router.publish({ message, fanout: 'live-only' });

        expect(result.status).toBe('failed');
        expect(notices).toEqual([]);
    });

    it('refuses durable room work when the publisher cannot authorize a frozen room audience', async () => {
        const snapshot = createGroupSnapshot(2, ['remote-session']);
        const groupRef = {
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId
        };
        const outbox = new InMemoryQueueBox(new Map());
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            readServerPublishAudience: async () => undefined,
            livePublication: {
                transport: { publish: async () => {}, subscribe: async () => {} },
                channel: 'ws-channel',
                publisherId: 'server-a',
                decideDelivery: deliverToOpenSocket
            }
        });
        const base = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'game-server',
                route: newALRoute('room.match', 'message', groupRef.groupId),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef }
            }
        );
        const message = {
            ...base,
            qos: { durability: { algo: 'local-outbox' as const }, ack: { algo: 'hop' as const } }
        };

        const result = await router.publish({ message, fanout: 'outbox' });

        expect(result.status).toBe('failed');
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('uses a canonical inbound key for an oversized admitted room publication', async () => {
        const snapshot = createGroupSnapshot(2, ['remote-session']);
        const groupRef = {
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId
        };
        const notices: LiveWsNotice[] = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                notices.push(notice);
            },
            subscribe: async () => {}
        };
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: new JsonWebSocketServer(),
            name: 'server-a'
        });
        onTestFinished(() => service.dispose());
        const router = new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            nowEpochMs: () => 100,
            authorizeRoomMessage: ({ message }) => ({
                authorized: true,
                audience: { targets: message.targets!, sessions: snapshot.activeSessions, snapshotVersion: 2, recipientConnectionGenerationIds: {} }
            }),
            livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
        });
        const base = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: newALRoute('room.match', groupRef.groupId, 'message'),
                scope: 'room',
                typeId: 'room.match.v1',
                resource: { tick: 1 },
                options: { groupRef }
            }
        );
        const message = {
            ...base,
            constraints: { expiresAtMs: 10_000 },
            payload: { ...base.payload, resource: JSON.stringify('x'.repeat(64_000)) }
        };

        await router.route(message, {
            kind: 'ws-client',
            peerId: 'sender',
            authenticatedScope: { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId },
            groupRecipientPeerIds: ['remote-session']
        });

        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatchObject({
            delivery: 'inbound-key',
            audienceMode: 'room',
            inbound: { reference: { senderId: 'sender', msgId: message.id.msgId } }
        });
    });
});

interface ScopedSocketsFixture {
    readonly router: RallarServerWsRouter;
    readonly sockets: ReadonlyMap<string, TestWebSocket>;
}

function createServerUnicast(toPeerId: string, text: string): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server-a',
        route: newALRoute('app.live', 'message', 'reply'),
        scope: 'all',
        typeId: 'app.live.v1',
        resource: { text }
    });
    return { ...base, targets: { mode: 'unicast', toPeerId } };
}

/**
 * A router over two authenticated sockets, `in-scope` in app-1/workspace-1 and `foreign` in another application, with
 * the session route decision its live publication asks for a unicast.
 */
function createScopedSocketsFixture(
    notices: LiveWsNotice[],
    authorizeRoomMessage?: RallarServerWsRoomAuthorizer,
    decideDelivery: DecideSessionRouteDelivery = deliverToOpenSocket
): ScopedSocketsFixture {
    const socket = new JsonWebSocketServer();
    const sockets = new Map<string, TestWebSocket>();
    for (const sessionId of ['in-scope', 'foreign']) {
        const native = new TestWebSocket(`ws://${sessionId}`);
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: sessionId, socket: native }));
        sockets.set(sessionId, native);
    }
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket,
        name: 'server-a',
        readAuthenticatedConnectionScope: (connection) => ({
            scope: connection.id === 'foreign' ? { ...SCOPE, applicationId: 'app-2' } : SCOPE,
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolveBroadcastRecipients: () => [...sockets.keys()].map((peerId) => ({ peerId, connectionId: peerId }))
        }
    });
    onTestFinished(() => service.dispose());
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage,
        nowEpochMs: () => 100,
        livePublication: {
            transport: {
                publish: async (notice) => {
                    notices.push(notice);
                },
                subscribe: async () => {}
            },
            channel: 'ws-channel',
            publisherId: 'server-a',
            decideDelivery
        }
    });
    return { router, sockets };
}

/** A router whose one socket, `local-session`, is current and authorized but throws on every write. */
function createFailingLocalWriteRouter(publish: (notice: LiveWsNotice) => Promise<void>): RallarServerWsRouter {
    class FailingWebSocket extends TestWebSocket {
        override send(): number {
            throw new Error('socket send failed');
        }
    }
    const socket = new JsonWebSocketServer();
    const native = new FailingWebSocket('ws://local');
    native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'local-session', socket: native }));
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket,
        name: 'server-a',
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER })
    });
    onTestFinished(() => service.dispose());
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    return new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        nowEpochMs: () => 100,
        livePublication: {
            transport: { publish, subscribe: async () => {} },
            channel: 'ws-channel',
            publisherId: 'server-a',
            decideDelivery: deliverToOpenSocket
        }
    });
}

interface CanonicalRoomRow {
    readonly message: ALMessage;
    readonly groupRecipientPeerIds: readonly string[];
}

interface RoomClusterFixture {
    readonly router: RallarServerWsRouter;
    readonly groupRef: GroupRef;
    readonly sockets: ReadonlyMap<string, TestWebSocket>;
    readonly notices: readonly LiveWsNotice[];
    readonly canonical: Map<string, CanonicalRoomRow>;
    readonly remoteSent: ReadonlyArray<readonly string[]>;
}

/**
 * Server A holds the sockets `carol-1` and `dave-session`; server B reads the canonical inbound row a key notice
 * names. `carol-1` and `carol-2` are sessions of one principal in a room that also holds `bob-session` and `dave-session`.
 * `dave-session` is the room's director, so a leader send the canonical row names `carol-1` reaches it through that row
 * alone, as a send admitted before a succession does.
 */
async function createRoomClusterFixture(): Promise<RoomClusterFixture> {
    const base = createGroupSnapshot(2, ['bob-session', 'carol-1', 'carol-2', 'dave-session']);
    const appointment = createRallarGroupDirectorAppointment({
        session: { clientId: 'principal-dave-session', sessionId: 'dave-session' },
        now: 1
    });
    const snapshot = {
        ...base,
        group: { ...base.group, metadata: mergeRallarGroupDirectorMetadata(base.group.metadata, appointment) },
        activeSessions: base.activeSessions.map((session) => session.sessionId === 'carol-2' ? { ...session, principalId: 'principal-carol-1' } : session)
    };
    const groupRef = { ...SCOPE, groupId: snapshot.group.groupId };
    const notices: LiveWsNotice[] = [];
    const canonical = new Map<string, CanonicalRoomRow>();
    const remoteSent: Array<readonly string[]> = [];
    const subscribers: Array<(notice: LiveWsNotice) => Promise<void> | void> = [];
    const transport: LiveWsNoticeTransport = {
        publish: async (notice) => {
            notices.push(notice);
            for (const subscriber of subscribers) {
                await subscriber(notice);
            }
        },
        subscribe: async (_channel, onNotice) => {
            subscribers.push(onNotice);
        }
    };
    const socket = new JsonWebSocketServer();
    const sockets = new Map<string, TestWebSocket>();
    for (const sessionId of ['carol-1', 'dave-session']) {
        const native = new TestWebSocket(`ws://${sessionId}`);
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: sessionId, socket: native }));
        sockets.set(sessionId, native);
    }
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket,
        name: 'server-a',
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER })
    });
    onTestFinished(() => service.dispose());
    await installLiveWsNoticeSubscriber({
        transport,
        channel: 'ws-channel',
        publisherId: 'server-b',
        nowMs: () => 100,
        inboundStores: [{
            namespace: service.getInboundNamespace(),
            readDeliverySurface: async (reference) => {
                const row = canonical.get(reference.msgId);
                return row && {
                    msg: row.message,
                    source: { kind: 'ws-client', peerId: row.message.id.senderId, authenticatedScope: SCOPE, groupRecipientPeerIds: row.groupRecipientPeerIds },
                    nowMs: 100,
                    supersedenceKey: null,
                    supersedence: {},
                    supersedenceTrackTtlMs: 1000
                };
            }
        }],
        resolveBroadRecipientSessionIds: () => [],
        filterEligibleRecipientSessionIds: (ids) => ids,
        sendToTargetsWithResult: ({ recipientSessionIds }) => {
            remoteSent.push(recipientSessionIds);
        }
    });
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage: createGroupRoomWsAuthorizer({
            readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
            readGroupSnapshot: () => snapshot,
            readPreActivationAppData: () => 'allowed',
            nowEpochMs: () => 100
        }),
        nowEpochMs: () => 100,
        livePublication: { transport, channel: 'ws-channel', publisherId: 'server-a', decideDelivery: deliverToOpenSocket }
    });
    return { router, groupRef, sockets, notices, canonical, remoteSent };
}
