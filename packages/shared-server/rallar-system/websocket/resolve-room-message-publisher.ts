import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { RallarServerWsRoomAuthorizationInput } from './router/rallar-server-ws-router-contracts.ts';

/** The session that publishes a room message, and the member it publishes as. */
export interface RoomMessagePublisher {
    readonly sessionId: string;
    readonly principalId: string;
}

/**
 * The publisher a room message is admitted for, once the room's policy has passed its sender: the sender's session in
 * the room's presence for a first hand-on; for a resend, the member the first hand-on admitted, whose session may have
 * left the room's presence since (D1). Nothing when a first hand-on's sender is not in the room's presence.
 */
export function resolveRoomMessagePublisher(
    input: Pick<RallarServerWsRoomAuthorizationInput, 'senderId' | 'resendSenderPrincipalId'>,
    snapshot: GroupSnapshot
): RoomMessagePublisher | undefined {
    if (input.resendSenderPrincipalId !== undefined) {
        return { sessionId: input.senderId, principalId: input.resendSenderPrincipalId };
    }
    const session = snapshot.activeSessions.find((candidate) => candidate.sessionId === input.senderId);
    return session === undefined ? undefined : { sessionId: session.sessionId, principalId: session.principalId };
}
