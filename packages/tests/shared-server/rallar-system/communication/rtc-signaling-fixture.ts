import { DirectMessageRoomCheck } from '@shared-server/rallar-system/communication/direct-message-room-check.ts';
import type { InstallRtcSignalDeliveryInput } from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { AdminOperationsDirectMessageCounts, AdminOperationsRtcSignalCounts } from '@shared/api/admin-operations-types.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import { createGroupSnapshot } from '../websocket/ws-topic-room-authorizer-fixture.ts';

/** The counts of a delivery that took no message. */
export const NO_DIRECT_MESSAGE_COUNTS: AdminOperationsDirectMessageCounts = {
    accepted: 0,
    received: 0,
    written: 0,
    forwarded: 0,
    notHere: 0,
    dropped: {
        expired: 0,
        'not-members': 0,
        'lease-not-valid': 0,
        'not-written': 0,
        'recipient-not-here': 0,
        'link-down': 0,
        'link-full': 0,
        'too-large': 0,
        'pair-full': 0,
        'process-full': 0,
        invalid: 0,
        failed: 0
    },
    waiting: { messages: 0, bytes: 0 }
};

/** What the admin read says of the signals of a process that took none. */
export const NO_RTC_SIGNAL_COUNTS: AdminOperationsRtcSignalCounts = { ...NO_DIRECT_MESSAGE_COUNTS, lateRoomReads: 0 };

/** The links of a process that has none. */
export const NO_RTC_SIGNAL_LINKS: InstallRtcSignalDeliveryInput['links'] = {
    sendDirectMessage: () => ({ sent: 0, 'link-down': 0, 'link-full': 0, 'too-large': 0 }),
    onDirectMessageDo: () => {}
};

/** The room every fixture signal names, in the scope the ingress fixture authenticates its connections in. */
export const RTC_SIGNALING_ROOM: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'signal-room' };

/** The fixture room with one active member, live in its presence, for each session. */
export function createRtcSignalingRoom(
    sessionIds: readonly [string, ...string[]] = ['sender', 'receiver'],
    room: GroupRef = RTC_SIGNALING_ROOM
): GroupSnapshot {
    return createGroupSnapshot({ ...room, sessionIds, snapshotVersion: 2 });
}

/** The room check of a process whose every room has these members, for a test about what comes after the check. */
export function createRoomCheckOfMembers(...sessionIds: readonly [string, ...string[]]): DirectMessageRoomCheck {
    const timers = createDefaultElapsedTimers();
    return new DirectMessageRoomCheck({
        readRoom: async (room) => ({
            snapshot: createRtcSignalingRoom(sessionIds, room),
            currentAtMs: timers.nowMs(),
            preActivationAppData: undefined
        }),
        nowEpochMs: () => Date.now(),
        timers,
        databaseConnections: 5
    });
}

/**
 * Admits a signal, which names its room, as the API's router does: the service refuses every message that names a room
 * while no authority is installed.
 */
export function admitRoomNamingSignals(service: Pick<WsQueueBoxServerService, 'authorizeInboundMessagesWith'>): void {
    service.authorizeInboundMessagesWith({ sendNacks: false, authorize: async () => ({ authorized: true }) });
}

/** An offer from `senderId` to `toId`; its trace id is the offer id behind `trace-` unless one is given. */
export function createRtcSignalingMessage(
    offerId: string,
    {
        sdp = 'sdp',
        senderId = 'sender',
        toId = 'receiver',
        traceId = `trace-${offerId}`,
        room = RTC_SIGNALING_ROOM,
        isRepeated = false,
        ttlMs = 30_000
    } = {}
): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId,
            route: newALEventRoute(AppTopics.rtcSignaling, toId, 'offer'),
            toPeerId: toId,
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: senderId,
                toId,
                sessionId: senderId,
                token: 'fixture-ticket',
                signalType: 'Offer',
                offerId,
                ...(isRepeated ? { repeated: true } : {}),
                connectionGeneration: 1,
                payload: { description: { type: 'offer', sdp }, candidate: null }
            },
            options: { traceId, ttlMs, groupRef: room }
        }
    );
}
