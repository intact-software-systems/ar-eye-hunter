import type { GroupRef } from '@shared/api/group-types.ts';

import type { AuthSessionPersistence } from '../../auth/persistence/auth-session-persistence.ts';
import type { FriendsMutationRead } from '../../friends/friends-mutation-contracts.ts';
import type { FriendsService } from '../../friends/friends-service.ts';

export namespace AccountDelivery {
    export interface Dependencies {
        readonly friends: Pick<FriendsService, 'readMutation'>;
        readonly authSessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
    }
    export interface Input {
        readonly principalId: string;
        readonly sessionId: string;
        readonly recipientId: string;
        readonly lobby: GroupRef;
        readonly requestId: string;
        readonly nowEpochMs: number;
        readonly traceId: string;
        readonly capturedAtEpochMs: number;
    }
}

/** Delivery uses the ordinary friends profile. Only the enclosing invitation can authorize a party's entry. */
export async function readAccountDelivery(
    { friends, authSessions }: AccountDelivery.Dependencies,
    input: AccountDelivery.Input
): Promise<FriendsMutationRead | null> {
    const { principalId, sessionId, recipientId, lobby, requestId, nowEpochMs, traceId, capturedAtEpochMs } = input;
    const session = await authSessions.findSessionBySessionIdEntry(sessionId);
    if (!session || session.value.guestRoom || session.value.issuedAtEpochMs > nowEpochMs) {
        return null;
    }
    return friends.readMutation(
        {
            principalId,
            sessionId,
            sessionIssuedAtEpochMs: session.value.issuedAtEpochMs,
            sessionExpiresAtEpochMs: session.value.expiresAtEpochMs,
            capturedAtEpochMs,
            requestId,
            request: { action: 'invite', kind: 'room', principalId: recipientId, roomRef: lobby }
        },
        traceId,
        { session, nowEpochMs }
    );
}
