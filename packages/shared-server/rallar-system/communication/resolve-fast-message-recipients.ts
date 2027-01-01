import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import { resolveALAdmittedRoomAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { filterLiveWsRoomRecipientSessionIds } from '../queue-pubsub/live-ws-audience.ts';
import { authorizeRallarServerWsIngress } from '../websocket/router/decode-rallar-server-ws-ingress.ts';
import { toRallarServerWsClientDeliveryPeerIds } from '../websocket/router/rallar-server-ws-publication-audience.ts';
import { createGroupRoomWsAuthorizer } from '../websocket/ws-topic-room-authorizer.ts';
import type { DirectMessageRoomCheck } from './direct-message-room-check.ts';

/**
 * The sessions a fast message or a live value goes to: those a stored message with the same targets would reach, by the
 * same rules for its sender and its room, judged on the remembered room and with no read of its own. `undefined` when the
 * room refuses the message, or when it names its recipients and the room holds none of them: they may have just joined, so
 * a newer read is asked. One that reaches some of those it names waits for no read, as one for the whole room does not.
 */
export async function resolveFastMessageRecipients(
    message: ALMessage,
    { snapshot, preActivationAppData }: DirectMessageRoomCheck.Room,
    nowEpochMs: number
): Promise<readonly string[] | undefined> {
    const { targets, id, route } = message;
    const authorization = await authorizeRallarServerWsIngress({
        message,
        definition: { topicId: route.topicId, scope: 'room', participation: 'members' },
        topic: { participation: 'members' },
        senderId: id.senderId,
        authorizeRoomMessage: createGroupRoomWsAuthorizer({
            readGroupSnapshot: () => snapshot,
            // Only a granted topic asks for it, and nothing on such a topic is delivered directly.
            readPublicationAuthority: () => undefined,
            readPreActivationAppData: () => preActivationAppData ?? 'blocked-until-active',
            nowEpochMs: () => nowEpochMs
        }),
        resendSenderPrincipalId: undefined
    });
    if (!authorization.authorized || authorization.audience === undefined || targets === undefined) {
        return undefined;
    }
    const members = authorization.audience.sessions.map((session) => session.sessionId);
    const recipients = filterLiveWsRoomRecipientSessionIds(
        targets,
        id.senderId,
        toRallarServerWsClientDeliveryPeerIds(message, resolveALAdmittedRoomAudience(message, members))
    );
    return recipients.length === 0 && isForAnAbsentMember(targets, id.senderId, members) ? undefined : recipients;
}

/** Whether a message that reaches nobody names someone else than its sender, whom a newer read of the room may show. */
function isForAnAbsentMember(targets: ALTargets, senderId: string, members: readonly string[]): boolean {
    if (targets.mode === 'unicast') {
        return true;
    }
    const exceptPeerIds = targets.mode === 'broadcast' ? targets.exceptPeerIds : undefined;
    return targets.recipientPeerIds === undefined
        ? targets.mode === 'broadcast' && targets.scope === 'principal' && members.length === 0
        : targets.recipientPeerIds.some((peerId) => peerId !== senderId && !exceptPeerIds?.includes(peerId));
}
