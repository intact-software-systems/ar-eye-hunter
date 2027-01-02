import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createRallarMiddlewareInfrastructure } from '@shared-server/rallar-system/middleware/create-rallar-middleware-infrastructure.ts';
import { encodeLiveWsNotice, type LiveWsNotice, type LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALBroadcastMessage, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from '../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { createRallarMiddlewareTestRuntime } from './rallar-middleware-test-runtime.ts';

const scope = { applicationId: 'app', workspaceId: 'workspace' };

describe('middleware remote live WS notices', () => {
    it.each([
        { mode: 'peer', workspaceId: 'workspace', principalId: undefined, sentCount: 1 },
        { mode: 'peer', workspaceId: 'other', principalId: undefined, sentCount: 0 },
        { mode: 'broad', workspaceId: 'other', principalId: undefined, sentCount: 1 },
        { mode: 'principal', workspaceId: 'workspace', principalId: 'intended', sentCount: 1 },
        { mode: 'principal', workspaceId: 'workspace', principalId: 'other', sentCount: 0 }
    ])('delivers $mode notice to workspace $workspaceId and principal $principalId only when eligible', async ({
        mode,
        workspaceId,
        principalId,
        sentCount
    }) => {
        let receive: ((notice: LiveWsNotice) => Promise<void> | void) | undefined;
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                await receive?.(notice);
            },
            subscribe: async (_channel, callback) => {
                receive = callback;
            }
        };
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://remote');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'remote-session', socket: native }));
        const duration = Temporal.Duration.from({ seconds: 10 });
        const resilience = ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, duration, duration, duration));
        const fixture = createRallarMiddlewareTestRuntime({ resilience: { inbox: resilience, outbox: resilience, appOutbox: resilience } });
        const engine = new InboxOutboxEngine();
        const runtime = createRallarMiddlewareInfrastructure({
            ...fixture.options,
            webSocketServer: socket,
            targetResolver: { requiresFrozenAudience: () => false },
            readAuthenticatedConnectionScope: (connection) =>
                socket.connections.get(connection.id) === connection
                    ? { scope: { applicationId: 'app', workspaceId }, principalId, expiresAtEpochMs: Date.now() + 60_000 }
                    : undefined,
            liveWsNoticeSubscriber: {
                transport,
                channel: 'live',
                publisherId: 'receiver',
                nowMs: Date.now,
                filterEligibleRecipientSessionIds: (ids) => ids
            }
        }, engine);
        onTestFinished(async () => {
            const cleanup = await Promise.allSettled([runtime.wsQBoxServerService.dispose(), engine.stop()]);
            const failure = cleanup.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        await runtime.liveWsNoticeSubscriberReadiness;
        const route = { topicId: 'app.notice', contextId: 'direct', resourceId: 'notice' };
        const common = { channel: 'live', publisherId: 'remote-publisher', expiresAtMs: Date.now() + 30_000 };
        const encoded = mode === 'peer'
            ? encodeLiveWsNotice({
                ...common,
                scope,
                audience: { mode: 'peer', recipientSessionIds: ['remote-session'] },
                message: newALUnicastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender',
                    route,
                    toPeerId: 'remote-session',
                    typeId: 'notice.v1',
                    resource: { value: 'peer' }
                })
            })
            : mode === 'principal'
            ? encodeLiveWsNotice({
                ...common,
                scope,
                audience: {
                    mode: 'principal',
                    principalRef: { ...scope, principalId: 'intended' },
                    recipientSessionIds: ['remote-session']
                },
                message: {
                    ...newALBroadcastMessage({
                        createdAtEpochMs: Date.now(),
                        senderId: 'sender',
                        route,
                        scope: 'all',
                        typeId: 'notice.v1',
                        resource: { value: mode }
                    }),
                    targets: {
                        mode: 'broadcast',
                        scope: 'principal',
                        principalRef: { ...scope, principalId: 'intended' }
                    }
                }
            })
            : encodeLiveWsNotice({
                ...common,
                audience: { mode: 'broad', targetMode: 'all' },
                message: newALBroadcastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender',
                    route,
                    scope: 'all',
                    typeId: 'notice.v1',
                    resource: { value: 'broad' }
                })
            });
        if (encoded.kind !== 'inline') {
            throw new Error('Expected inline notice');
        }

        await transport.publish(encoded.notice);

        expect(native.sent).toHaveLength(sentCount);
        if (sentCount > 0) {
            expect(decodeSentALMessage(String(native.sent[0])).payload.resource).toBe(JSON.stringify({ value: mode }));
        }
    });

    it('rechecks a notice-only deadline after recipient filtering and before the remote socket send', async () => {
        let nowMs = Date.now();
        const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        onTestFinished(() => dateNow.mockRestore());
        let receive: ((notice: LiveWsNotice) => Promise<void> | void) | undefined;
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                await receive?.(notice);
            },
            subscribe: async (_channel, callback) => {
                receive = callback;
            }
        };
        const socket = new JsonWebSocketServer();
        const native = new TestWebSocket('ws://remote');
        native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: 'remote-session', socket: native }));
        const duration = Temporal.Duration.from({ seconds: 10 });
        const resilience = ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, duration, duration, duration));
        const fixture = createRallarMiddlewareTestRuntime({ resilience: { inbox: resilience, outbox: resilience, appOutbox: resilience } });
        const engine = new InboxOutboxEngine();
        const expiresAtMs = nowMs + 100;
        const runtime = createRallarMiddlewareInfrastructure({
            ...fixture.options,
            webSocketServer: socket,
            targetResolver: { requiresFrozenAudience: () => false },
            readAuthenticatedConnectionScope: () => ({ scope, expiresAtEpochMs: nowMs + 60_000 }),
            liveWsNoticeSubscriber: {
                transport,
                channel: 'live',
                publisherId: 'receiver',
                nowMs: () => nowMs,
                filterEligibleRecipientSessionIds: (ids) => {
                    nowMs = expiresAtMs + 1;
                    return ids;
                }
            }
        }, engine);
        onTestFinished(async () => {
            const cleanup = await Promise.allSettled([runtime.wsQBoxServerService.dispose(), engine.stop()]);
            const failure = cleanup.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        await runtime.liveWsNoticeSubscriberReadiness;
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'app.notice', contextId: 'direct', resourceId: 'notice' },
                scope: 'all',
                typeId: 'notice.v1',
                resource: { value: 'late' }
            }
        );
        const encoded = encodeLiveWsNotice({
            channel: 'live',
            publisherId: 'remote-publisher',
            expiresAtMs,
            audience: { mode: 'broad', targetMode: 'all' },
            message
        });
        if (encoded.kind !== 'inline') {
            throw new Error('Expected inline notice');
        }

        await transport.publish(encoded.notice);

        expect(native.sent).toEqual([]);
    });
});
