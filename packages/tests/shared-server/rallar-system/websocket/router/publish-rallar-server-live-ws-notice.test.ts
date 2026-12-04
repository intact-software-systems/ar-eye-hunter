import { describe, expect, it, onTestFinished } from 'vitest';

import {
    publishRallarServerWsMessage,
    type PublishRallarServerWsMessageInput
} from '@shared-server/rallar-system/websocket/router/publish-rallar-server-ws-message.ts';
import type {
    RallarServerWsRoomAudience,
    RallarServerWsTopicAccess
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { newALBroadcastMessage, newALRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { WsDeliveryDiagnosticsEvent } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createRecordingLiveWsPublication } from './recording-live-ws-publication.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const SCOPE = { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId };
const PRINCIPAL = { ...SCOPE, principalId: 'principal-p' };
const MEMBERS: RallarServerWsTopicAccess = { participation: 'members' };
const SERVER_TOPIC: RallarServerWsTopicAccess = { participation: 'server', serverProducerIds: ['server'] };
const ROOM_CHAT = newALBroadcastMessage({
    createdAtEpochMs: Date.now(),
    senderId: 'alice',
    route: newALRoute('room.chat', 'room-1', 'chat'),
    scope: 'room',
    typeId: 'chat.v1',
    resource: { text: 'hello' },
    options: { groupRef: ROOM }
});
const NO_RECIPIENT: WsDeliveryDiagnosticsEvent = { kind: 'room-publication-no-recipient' };

describe('a live room publication admitted while its audience has no recipient', () => {
    it('is counted once, and publishes and returns what it does uncounted', async () => {
        const uncounted = await publishLive({ message: ROOM_CHAT, audience: roomAudience([]), counted: false });
        const counted = await publishLive({ message: ROOM_CHAT, audience: roomAudience([]), counted: true });

        expect(counted.events).toEqual([NO_RECIPIENT]);
        expect(counted.publication).toEqual(uncounted.publication);
        expect(counted.publication.result.status).toBe('cluster-published');
        expect(counted.notices).toEqual(uncounted.notices);
    });

    it('is counted when the only session its audience names is the sender\'s own', async () => {
        const published = await publishLive({ message: ROOM_CHAT, audience: roomAudience(['alice']), counted: true });

        expect(published.events).toEqual([NO_RECIPIENT]);
    });

    it('is counted for a server topic whose live members have no captured connection generation', async () => {
        const published = await publishLive({
            message: ROOM_CHAT,
            audience: roomAudience(['bob']),
            topic: SERVER_TOPIC,
            counted: true
        });

        expect(published.events).toEqual([NO_RECIPIENT]);
    });

    it('publishes as it does uncounted when the diagnostics sink throws', async () => {
        const uncounted = await publishLive({ message: ROOM_CHAT, audience: roomAudience([]), counted: false });
        const throwing = await publishLive({
            message: ROOM_CHAT,
            audience: roomAudience([]),
            counted: true,
            throwingSink: true
        });

        expect(throwing.publication).toEqual(uncounted.publication);
        expect(throwing.notices).toEqual(uncounted.notices);
    });

    it('is not counted when its audience holds another session', async () => {
        const published = await publishLive({ message: ROOM_CHAT, audience: roomAudience(['alice', 'bob']), counted: true });

        expect(published.events).toEqual([]);
        expect(published.publication.result.status).toBe('cluster-published');
    });
});

describe('a live publication whose audience is not a room audience', () => {
    it.each<[string, ALMessage]>([
        [
            'a unicast',
            newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: newALRoute('app.reply', 'reply', 'p'),
                typeId: 'reply.v1',
                resource: {},
                toPeerId: 'absent-session'
            })
        ],
        ['a principal audience with no live session', {
            ...ROOM_CHAT,
            targets: { mode: 'broadcast', scope: 'principal', principalRef: PRINCIPAL }
        }],
        [
            'a broad audience',
            newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'server',
                route: newALRoute('app.live', 'message', 'all'),
                scope: 'all',
                typeId: 'app.live.v1',
                resource: {}
            })
        ]
    ])('is not counted for %s', async (_name, message) => {
        const published = await publishLive({ message, audience: undefined, counted: true, principalSessionIds: [] });

        expect(published.events).toEqual([]);
        expect(published.publication.result.status).toBe('cluster-published');
    });

    it('is not counted when its audience is missing', async () => {
        const principalMessage: ALMessage = {
            ...ROOM_CHAT,
            targets: { mode: 'broadcast', scope: 'principal', principalRef: PRINCIPAL }
        };

        const published = await publishLive({
            message: principalMessage,
            audience: undefined,
            counted: true,
            principalSessionIds: undefined
        });

        expect(published.events).toEqual([]);
        expect(published.publication.result.status).toBe('failed');
    });
});

interface PublishLiveInput {
    readonly message: ALMessage;
    readonly audience: RallarServerWsRoomAudience | undefined;
    readonly counted: boolean;
    readonly topic?: RallarServerWsTopicAccess;
    readonly principalSessionIds?: readonly string[] | undefined;
    readonly throwingSink?: boolean;
}

/** One live-only publish through a fresh service, with or without a delivery diagnostics sink on its live publication. */
async function publishLive(input: PublishLiveInput) {
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket: new JsonWebSocketServer(),
        name: 'server'
    });
    onTestFinished(() => service.dispose());
    const recording = createRecordingLiveWsPublication();
    const events: WsDeliveryDiagnosticsEvent[] = [];
    const publishInput: PublishRallarServerWsMessageInput = {
        service,
        message: input.message,
        fanout: 'live-only',
        audience: input.audience,
        inboundScope: input.message.targets?.mode === 'unicast' ? SCOPE : undefined,
        nowEpochMs: 100,
        origin: 'admitted',
        definition: undefined,
        topic: input.topic ?? MEMBERS,
        senderId: input.message.id.senderId,
        producerId: undefined,
        livePublication: {
            ...recording.livePublication,
            readPrincipalSessionIds: async () => input.principalSessionIds,
            ...(input.counted ? { deliveryDiagnostics: (event) => recordEvent(input, events, event) } : {})
        }
    };
    const publication = await publishRallarServerWsMessage(publishInput);
    return { publication, events, notices: recording.notices };
}

function recordEvent(
    input: PublishLiveInput,
    events: WsDeliveryDiagnosticsEvent[],
    event: WsDeliveryDiagnosticsEvent
): void {
    if (input.throwingSink) {
        throw new Error('diagnostics sink failed');
    }
    events.push(event);
}

function roomAudience(sessionIds: readonly string[]): RallarServerWsRoomAudience {
    return {
        targets: ROOM_CHAT.targets!,
        sessions: sessionIds.map(liveSession),
        snapshotVersion: 4,
        recipientConnectionGenerationIds: {}
    };
}

function liveSession(sessionId: string): GroupPresenceSession {
    return {
        ...ROOM,
        sessionId,
        principalId: `principal-${sessionId}`,
        generationId: `generation-${sessionId}`,
        connectionGenerationId: `ws-generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 4_000_000_000_000,
        status: 'active',
        disconnectReason: null,
        disconnectedAtEpochMs: null
    };
}
