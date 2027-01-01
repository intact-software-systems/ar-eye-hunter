import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALAdmittedRoomAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { filterLiveWsRoomRecipientSessionIds } from '../queue-pubsub/live-ws-audience.ts';
import { authorizeRallarServerWsIngress } from '../websocket/router/decode-rallar-server-ws-ingress.ts';
import { toRallarServerWsClientDeliveryPeerIds } from '../websocket/router/rallar-server-ws-publication-audience.ts';
import { createGroupRoomWsAuthorizer } from '../websocket/ws-topic-room-authorizer.ts';
import type { DirectMessageRoomCheck } from './direct-message-room-check.ts';

/**
 * The sessions a fast message or a live value goes to: those a stored message with the same targets would reach, by the
 * same rules for its sender and its room, judged on the remembered room and with no read of its own. `undefined` when the
 * room refuses the message, or when it names one recipient that is no current member.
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
    return targets.mode === 'unicast' && recipients.length === 0 ? undefined : recipients;
}
