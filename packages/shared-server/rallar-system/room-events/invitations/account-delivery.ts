import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { AuthSessionPersistence } from '../../auth/persistence/auth-session-persistence.ts';
import type { FriendsMutationRead } from '../../friends/friends-mutation-contracts.ts';
import {
    friendInvitationId,
    FRIENDS_PROFILE_NAMESPACE,
    withoutFriendInvitation
} from '../../friends/friends-profile.ts';
import type { FriendsService } from '../../friends/friends-service.ts';
import { readFriendConsent, type AccountParty, type FriendConsent } from './account-party.ts';
import { isInvitationClosed, type EventInvitationRecord } from './event-invitation-store.ts';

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
        readonly invitationId: string;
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
    const { principalId, sessionId, recipientId, lobby, invitationId, nowEpochMs, traceId, capturedAtEpochMs } = input;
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
            requestId: deliveryRequestId(invitationId),
            request: { action: 'invite', kind: 'room', principalId: recipientId, roomRef: lobby }
        },
        traceId,
        { session, nowEpochMs }
    );
}

// The colon is outside the public request ID alphabet. A normal room share cannot recreate this delivery.
function deliveryRequestId(invitationId: string): string {
    return 'event:' + invitationId;
}

export async function readDeliveredConsent(
    deps: AccountParty.Dependencies,
    record: EventInvitationRecord,
    leaders: { readonly sender: string; readonly recipient: string; }
): Promise<FriendConsent | null> {
    const consent = await readFriendConsent(deps, leaders.sender, leaders.recipient);
    if (!consent || isInvitationClosed(record)) {
        return consent;
    }
    // Blocking, dismissing or replacing this delivery ends the original authorization permanently.
    const id = friendInvitationId(leaders.sender, deliveryRequestId(record.invitationId));
    const delivered = consent.recipientProfile.invitations.some((invitation) =>
        invitation.invitationId === id && invitation.senderPrincipalId === leaders.sender &&
        invitation.kind === 'room' && isSameGroupRef(invitation.roomRef, record.lobby) &&
        invitation.expiresAtEpochMs === record.expiresAtEpochMs
    );
    return delivered ? consent : null;
}

export function deliveryFences(
    consent: FriendConsent,
    senderId: string,
    after: EventInvitationRecord
): readonly RuntimeStateGuardedBatchEffect[] {
    const sender = fenceRuntimeStateEntry(FRIENDS_PROFILE_NAMESPACE, consent.sender);
    const recipient = fenceRuntimeStateEntry(FRIENDS_PROFILE_NAMESPACE, consent.recipient);
    if (!isInvitationClosed(after)) {
        return [sender, recipient];
    }
    const id = friendInvitationId(senderId, deliveryRequestId(after.invitationId));
    const withdrawal = { ...recipient, value: JSON.stringify(withoutFriendInvitation(consent.recipientProfile, id)) };
    return [sender, withdrawal];
}
