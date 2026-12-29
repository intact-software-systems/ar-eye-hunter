import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import { isReservedRallarWsTopicId } from '@shared/api/rallar-validation.ts';
import type { WsServerInboundAuthorization } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';

import { authorizeRallarServerWsIngress } from './decode-rallar-server-ws-ingress.ts';
import type {
    RallarServerWsRoomAuthorizer,
    RallarServerWsSharedRoom
} from './rallar-server-ws-router-contracts.ts';
import type { RallarServerWsTopicRegistry } from './rallar-server-ws-topic-registry.ts';

export interface AuthorizeRallarServerWsNoneKeptReportInput {
    readonly report: ALNoneKeptReport;
    readonly registry: Pick<RallarServerWsTopicRegistry, 'find' | 'resolveAccess'>;
    readonly authorizeRoomMessage: RallarServerWsRoomAuthorizer | undefined;
}

/**
 * A report may go to an origin it names exactly when a value of that origin on the report's channel would reach the
 * report's sender now, by the room authority that admits such a value: both live in the room, and on a granted topic
 * the origin with `publish` and the sender with `subscribe` and a live election. Each origin is judged by itself, on
 * one read of the room and one audience for all. The topic's own payload callbacks are not asked, since the report carries no payload. A
 * refusal is never answered, and says the same of every origin.
 */
export async function authorizeRallarServerWsNoneKeptReport(
    input: AuthorizeRallarServerWsNoneKeptReportInput
): Promise<WsServerInboundAuthorization> {
    const { report } = input;
    const { topicId, origins } = report.refusedChannel;
    const sharedRoom: RallarServerWsSharedRoom = {};
    const judged = isReservedRallarWsTopicId(topicId)
        ? []
        : await Promise.all(origins.map(({ peerId }) => readReachingOrigin(input, peerId, sharedRoom)));
    const reached = judged.flatMap((origin) => origin ?? []);
    return reached.length > 0
        ? {
            authorized: true,
            roomAudience: {
                recipientPeerIds: reached.map(({ originPeerId }) => originPeerId),
                snapshotVersion: reached[0]!.snapshotVersion
            }
        }
        : {
            authorized: false,
            reason: 'unauthorized',
            rejectionCode: 'unauthorized',
            logMessage: `Refused a none-kept report of ${report.fromPeerId} on ${topicId}`,
            sendNack: false
        };
}

interface ReachingOrigin {
    readonly originPeerId: string;
    readonly snapshotVersion: number;
}

/** The origin, when a value of it would reach the report's sender. */
async function readReachingOrigin(
    { report, registry, authorizeRoomMessage }: AuthorizeRallarServerWsNoneKeptReportInput,
    originPeerId: string,
    sharedRoom: RallarServerWsSharedRoom
): Promise<ReachingOrigin | undefined> {
    const value = toReportedValue(report, originPeerId);
    const authorization = await authorizeRallarServerWsIngress({
        message: value,
        definition: registry.find(value),
        topic: registry.resolveAccess(value),
        senderId: originPeerId,
        authorizeRoomMessage,
        resendSenderPrincipalId: undefined,
        sharedRoom
    });
    const audience = authorization.authorized ? authorization.audience : undefined;
    return audience?.sessions.some((session) => session.sessionId === report.fromPeerId) === true
        ? { originPeerId, snapshotVersion: audience.snapshotVersion }
        : undefined;
}

/** A value the report speaks of, as far as the room authority reads one: its origin, room, topic and type. */
function toReportedValue(report: ALNoneKeptReport, originPeerId: string): ALMessage {
    const { groupRef, topicId, typeId } = report.refusedChannel;
    return {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: report.msgId,
            ts: report.observedAtEpochMs,
            senderId: originPeerId,
            traceId: report.msgId
        },
        route: { topicId, resourceId: report.msgId, contextId: groupRef.groupId },
        targets: { mode: 'multicast', groupRef },
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: { typeId, contentType: 'application/json', resource: 'null' }
    };
}
