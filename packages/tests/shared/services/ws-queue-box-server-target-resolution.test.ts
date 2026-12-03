import { describe, expect, it } from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type {
    WsServerResolvedRecipient,
    WsServerTargetResolver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { WsQueueBoxServerTargetResolution } from '@shared/services/ws-queue-box-server/ws-queue-box-server-target-resolution.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const GRANTED_TOPIC = 'room.feed';
const MEMBERS_TOPIC = 'room.chat';
const OPEN_SESSION: WsServerResolvedRecipient = { peerId: 'open', connectionId: 'open' };

function createResolution(targetResolver: Partial<WsServerTargetResolver>): WsQueueBoxServerTargetResolution {
    const socket = new JsonWebSocketServer();
    const native = new TestWebSocket('ws://target-resolution');
    native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: OPEN_SESSION.connectionId, socket: native }));
    return new WsQueueBoxServerTargetResolution({
        socket,
        targetResolver: {
            requiresFrozenAudience: (message) => message.route.topicId === GRANTED_TOPIC,
            ...targetResolver
        }
    });
}

const builderInput = (topicId: string) => ({
    createdAtEpochMs: 1_000,
    senderId: 'sender',
    route: { topicId, contextId: ROOM.groupId, resourceId: `${topicId}-resource` },
    typeId: 'feed.item.v1',
    resource: {}
});

function toMessagesByMode(topicId: string): Readonly<Record<'unicast' | 'multicast' | 'broadcast', ALMessage>> {
    return {
        unicast: newALUnicastMessage({ ...builderInput(topicId), toPeerId: OPEN_SESSION.peerId }),
        multicast: newALMulticastMessage({ ...builderInput(topicId), groupRef: ROOM }),
        broadcast: newALBroadcastMessage({ ...builderInput(topicId), scope: 'all' })
    };
}

const ANSWERING_RESOLVER: Partial<WsServerTargetResolver> = {
    resolvePeerRecipients: () => [OPEN_SESSION],
    resolveGroupRecipients: () => [OPEN_SESSION],
    resolveBroadcastRecipients: () => [OPEN_SESSION]
};

describe('WS server target resolution', () => {
    it('resolves nobody outbound for a frozen-audience message when the resolver omits its callbacks', () => {
        const resolution = createResolution({});
        const granted = toMessagesByMode(GRANTED_TOPIC);

        expect(resolution.resolveOutboundRecipients(granted.unicast)).toEqual([]);
        expect(resolution.resolveOutboundRecipients(granted.multicast)).toEqual([]);
        expect(resolution.resolveOutboundRecipients(granted.broadcast)).toEqual([]);
    });

    it('resolves nobody on any branch for a frozen-audience message whose resolver answers every callback', () => {
        const resolution = createResolution(ANSWERING_RESOLVER);

        for (const message of Object.values(toMessagesByMode(GRANTED_TOPIC))) {
            expect(resolution.resolveOutboundRecipients(message)).toEqual([]);
            expect(resolution.resolveInboundRecipients(message)).toEqual([]);
            expect(resolution.resolveRepairRecipients(message, [OPEN_SESSION.peerId])).toEqual([]);
        }
    });

    it('resolves a message that needs no frozen audience from its targets, fallbacks included', () => {
        const members = toMessagesByMode(MEMBERS_TOPIC);
        const fallbacks = createResolution({});
        const answering = createResolution(ANSWERING_RESOLVER);

        expect(fallbacks.resolveOutboundRecipients(members.unicast)).toEqual([OPEN_SESSION]);
        expect(fallbacks.resolveOutboundRecipients(members.broadcast)).toEqual([OPEN_SESSION]);
        for (const message of Object.values(members)) {
            expect(answering.resolveOutboundRecipients(message)).toEqual([OPEN_SESSION]);
            expect(answering.resolveInboundRecipients(message)).toEqual([OPEN_SESSION]);
            expect(answering.resolveRepairRecipients(message, [OPEN_SESSION.peerId])).toEqual([OPEN_SESSION]);
        }
    });

    it('resolves the captured sessions of a frozen audience only when a re-check judged it', () => {
        const resolution = createResolution({});
        const granted = toMessagesByMode(GRANTED_TOPIC).multicast;
        const members = toMessagesByMode(MEMBERS_TOPIC).multicast;
        const sessionIds = [OPEN_SESSION.peerId, 'closed'];
        const unjudged = (message: ALMessage) => resolution.isUnjudgedFrozenAudience(message, false);

        expect([unjudged(granted), unjudged(members), resolution.isUnjudgedFrozenAudience(granted, true)])
            .toEqual([true, false, false]);
        expect(resolution.resolveJudgedSessionRecipients(granted, sessionIds, unjudged(granted))).toEqual([]);
        expect(resolution.resolveJudgedSessionRecipients(granted, sessionIds, false)).toEqual([OPEN_SESSION]);
        expect(resolution.resolveJudgedSessionRecipients(members, sessionIds, unjudged(members))).toEqual([OPEN_SESSION]);
    });
});
