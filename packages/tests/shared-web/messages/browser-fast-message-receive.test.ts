import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { createBrowserWebSocketInbox } from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createSubscriptionsFixture } from './browser-rallar-message-subscriptions-fixture.ts';

beforeEach(() => {
    vi.stubGlobal('WebSocket', TestWebSocket);
});

afterEach(() => {
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

it('hands a fast message from the socket to the page\'s listener once, without a timer or a queue pass between', async () => {
    const page = createSubscriptionsFixture();
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket: new JsonWebSocketClient('ws://fast-receive', createPassThroughTransportFaultPort()),
        outbox: new InMemoryQueueBox(),
        sessionId: page.readSessionId(),
        serverPeerId: 'server',
        appHandOvers: page.handOvers.toSessionHandOvers(page.readSessionId())
    }).enableDefaultCallbacks();
    onTestFinished(() => service.close());
    const wsInbox = createBrowserWebSocketInbox({
        readMiddleware: () => {
            const context = createDefaultApiMiddlewareTestDouble();
            return { ...context, middleware: { ...context.middleware, webSocketQueueBox: service } };
        }
    });
    // Room events come first in a page and look at every message too.
    wsInbox.subscribe({ id: 'room-events', order: 10, onMessage: async () => {} });
    wsInbox.subscribe({ id: 'messages', order: 20, onMessage: page.deliver });
    const heights: number[] = [];
    page.subscriptions.subscribe<{ height: number; }>('ws', { topicId: 'app.jump', typeId: 'app.jump.v1' }, (message) => {
        heights.push(message.payload.height);
    });
    const connecting = service.socket.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1)!;
    socket.open();
    await connecting;
    const frames = [1, 2, 3].map((height) => JSON.stringify(createJump(height)));

    for (const frame of [...frames, frames[0]!]) {
        socket.receive(frame);
    }
    await flushMicrotasks();

    expect(heights).toEqual([1, 2, 3]);
});

function createJump(height: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'ben',
        route: { topicId: 'app.jump', contextId: 'room', resourceId: `jump-${height}` },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'app.jump.v1',
        resource: { height },
        options: { ttlMs: 1_000, reliability: 'fast', ack: 'none' }
    });
}

/** Promise callbacks only: no timer, animation frame or queue engine turn can run in between. */
async function flushMicrotasks(): Promise<void> {
    for (let turn = 0; turn < 50; turn += 1) {
        await Promise.resolve();
    }
}
