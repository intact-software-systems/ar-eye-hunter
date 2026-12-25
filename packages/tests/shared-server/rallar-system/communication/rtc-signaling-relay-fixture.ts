import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import type { LiveWsNotice, LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import {
    createServerIngressFixture,
    type ServerIngressFixture,
    type ServerIngressFixtureOptions
} from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { createGroupSnapshot } from '../websocket/ws-topic-room-authorizer-fixture.ts';

export const RTC_SIGNALING_NOTICE_CHANNEL = 'ws-channel';

export interface LiveWsNoticeBus extends LiveWsNoticeTransport {
    readonly published: LiveWsNotice[];
}

/** Every subscriber receives every notice, its own publisher's included, as PostgreSQL LISTEN does. */
export function createLiveWsNoticeBus(): LiveWsNoticeBus {
    const subscribers: ((notice: LiveWsNotice) => Promise<void> | void)[] = [];
    const published: LiveWsNotice[] = [];
    return {
        published,
        publish: async (notice) => {
            published.push(notice);
            for (const subscriber of subscribers) {
                await subscriber(notice);
            }
        },
        subscribe: async (_channel, onNotice) => {
            subscribers.push(onNotice);
        }
    };
}

/** A receiving process writes a signal only to a socket its own decision lets it write, as the API's subscriber does. */
export async function installLiveWsNoticeBusSubscriber(
    fixture: ServerIngressFixture,
    bus: LiveWsNoticeBus,
    publisherId: string,
    decideDelivery: DecideSessionRouteDelivery = deliverToOpenSocket
): Promise<void> {
    await installLiveWsNoticeSubscriber({
        transport: bus,
        channel: RTC_SIGNALING_NOTICE_CHANNEL,
        publisherId,
        nowMs: Date.now,
        inboundStores: [fixture.admissionStore],
        resolveBroadRecipientSessionIds: () => [],
        filterEligibleRecipientSessionIds: (ids) => ids.filter((id) => decideDelivery(fixture.server.connections.get(id)) === 'write'),
        sendToTargetsWithResult: ({ message, recipientSessionIds, notice }) => {
            fixture.service.sendToTargetsWithResult({
                message,
                sentPositions: null,
                expiresAtMs: notice.expiresAtMs,
                recipientSessionIds,
                inboundScope: notice.scope,
                recipientScope: notice.scope,
                requireAuthenticatedRecipient: true
            });
        }
    });
}

/** The room every fixture signal names, in the scope the ingress fixture authenticates its connections in. */
export const RTC_SIGNALING_ROOM: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'signal-room' };

/** The fixture room with one active member, live in its presence, for each session. */
export function createRtcSignalingRoom(
    sessionIds: readonly [string, ...string[]] = ['sender', 'receiver'],
    room: GroupRef = RTC_SIGNALING_ROOM
): GroupSnapshot {
    return createGroupSnapshot({ ...room, sessionIds, snapshotVersion: 2 });
}

/** The relay's room read for a test about the route alone: every session the relay tests address is a member. */
export function readRtcSignalingRoom(): Promise<GroupSnapshot> {
    return Promise.resolve(createRtcSignalingRoom(['sender', 'receiver', 'remote', 'session-1', 'session-not-here']));
}

/**
 * Admits a signal, which names its room, as the API's router does for the topic the relay owns: the service refuses
 * every message that names a room while no authority is installed.
 */
export function admitRoomNamingSignals(service: ServerIngressFixture['service']): void {
    service.authorizeInboundMessagesWith({ sendNacks: false, authorize: async () => ({ authorized: true }) });
}

export async function createRtcSignalingServer(
    peerId: string,
    options: ServerIngressFixtureOptions = {}
): Promise<ServerIngressFixture> {
    const fixture = await createServerIngressFixture(undefined, peerId, options);
    admitRoomNamingSignals(fixture.service);
    return fixture;
}

export async function connectRtcSignalingReceiver(fixture: ServerIngressFixture): Promise<SimulatedWebSocket> {
    const receiver = new SimulatedWebSocket('ws://receiver');
    await receiver.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'receiver', socket: receiver }));
    return receiver;
}

export function createRtcSignalingMessage(
    offerId: string,
    { sdp = 'sdp', toId = 'receiver', traceId = `trace-${offerId}`, room = RTC_SIGNALING_ROOM, isRepeated = false } = {}
): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(AppTopics.rtcSignaling, toId, 'offer'),
            toPeerId: toId,
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: 'sender',
                toId,
                sessionId: 'sender',
                token: 'fixture-ticket',
                signalType: 'Offer',
                offerId,
                ...(isRepeated ? { repeated: true } : {}),
                connectionGeneration: 1,
                payload: { description: { type: 'offer', sdp }, candidate: null }
            },
            options: { traceId, ttlMs: 30000, groupRef: room }
        }
    );
}
