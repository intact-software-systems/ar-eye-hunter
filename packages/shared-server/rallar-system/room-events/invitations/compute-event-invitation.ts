import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { EventInvitationResult } from '@shared/api/room-events/event-invitation.ts';
import { computeFriendsMutation } from '../../friends/compute-friends-mutation.ts';
import type { FriendsMutationComputed, FriendsMutationRead } from '../../friends/friends-mutation-contracts.ts';
import type { GroupMutationComputedWrite } from '../../group-state/mutation/group-mutation-contracts.ts';
import {
    computeGuestAdmissionChange,
    type GuestAdmissionChange
} from '../../group-state/mutation/membership/guest-admission-change.ts';
import type { GroupMutationInput } from '../../group-state/mutation/orchestration/compute-group-mutation.ts';
import type { GuardedViewPublication } from '../../websocket/outbox/guarded-view-publication.ts';
import { computeAccountEventAdmission } from './account-event-admission.ts';
import { isInvitationClosed, type EventInvitationRecord } from './event-invitation-store.ts';
import type { InvitationCommand } from './invitation-command.ts';
import { invitationStamp, invitationView, memberClaim } from './invitation-view.ts';
import { publishInvitation } from './publish-invitation.ts';
import type { InvitationRead } from './read-event-invitation.ts';

export interface InvitationAttempt {
    readonly read: InvitationRead | null;
    readonly command: InvitationCommand;
    readonly delivery: FriendsMutationRead | null;
    readonly guest: GuestAdmissionChange.Read | null;
    readonly account: GroupMutationInput | null;
    readonly traceId: string;
    readonly serviceId: string;
    readonly retentionMs: number;
}

export interface InvitationOutcome {
    readonly result: EventInvitationResult;
    readonly validBeforeEpochMs: number | null;
    readonly publication: GuardedViewPublication | null;
    readonly delivery: FriendsMutationComputed | null;
    readonly admission: GroupMutationComputedWrite | null;
}

function invitationDeadline(read: InvitationRead, command: InvitationCommand) {
    return Math.min(
        read.record.expiresAtEpochMs,
        command.capturedAtEpochMs + 120_000,
        read.sessionExpiryEpochMs,
        read.event.validBeforeEpochMs,
        read.sender.validBeforeEpochMs,
        read.recipient?.validBeforeEpochMs ?? read.record.expiresAtEpochMs
    );
}

export function decideInvitation(read: InvitationRead, command: InvitationCommand): EventInvitationRecord | null {
    const { record, event, actor } = read;
    const view = invitationView(read);
    if (!view || invitationDeadline(read, command) <= read.now) {
        return null;
    }
    const { side, leader, status } = view;
    const request = command.request;
    if (request.action === 'claim') {
        const principal = request.guest?.principalId ?? actor.principalId;
        const claim = memberClaim(actor, record.lobby);
        // Departure frees a place, but the original claim stays spent.
        if (
            status !== 'accepted' || view.admitted ||
            record.claims.includes(claim) || event.removedClaims.includes(claim) ||
            !isSameGroupRef(record.lobby, request.lobby) ||
            event.guestHosted !== !!request.guest || event.removed.includes(principal) || principal === event.organizer
        ) {
            return null;
        }
        return { ...record, claims: [...record.claims, claim].sort() };
    }
    if (!leader) {
        return null;
    }
    switch (request.action) {
        case 'invite':
        case 'open':
            return !read.before && side === 'sender' ? record : null;
        case 'offer':
            return side === 'recipient' && status === 'pairing' ? { ...record, status: 'offered' } : null;
        case 'confirm':
            return side === 'sender' && status === 'offered' && view.matchingCode === request.matchingCode
                ? { ...record, status: 'pending' }
                : null;
        case 'accept':
            return side === 'recipient' && status === 'pending' ? { ...record, status: 'accepted' } : null;
        case 'decline':
            return side === 'recipient' && (status === 'offered' || status === 'pending')
                ? { ...record, status: 'declined' }
                : null;
        case 'revoke':
            return side === 'sender' && !isInvitationClosed(record)
                ? { ...record, status: 'revoked' }
                : null;
    }
}

export function computeEventInvitation(attempt: InvitationAttempt): InvitationOutcome {
    const { read, command } = attempt;
    const { invitationId, action } = command.request;
    const refused: InvitationOutcome = {
        result: { status: 'unavailable', invitationId },
        validBeforeEpochMs: null,
        publication: null,
        delivery: null,
        admission: null
    };
    if (!read || invitationStamp(read) !== command.authority) {
        return refused;
    }
    const after = decideInvitation(read, command);
    if (!after) {
        return refused;
    }
    const delivery = attempt.delivery ? computeFriendsMutation(attempt.delivery) : null;
    if (action === 'invite' && delivery?.result.status !== 'applied') {
        return refused;
    }
    const admission = action !== 'claim'
        ? null
        : attempt.guest
        ? computeGuestAdmissionChange(attempt.guest)
        : computeAccountEventAdmission(attempt.account);
    if (typeof admission === 'string') {
        return { ...refused, result: { invitationId, status: admission } };
    }
    const publication = publishInvitation(attempt, read, after);
    return {
        result: { invitationId, status: admission ? 'admitted' : after.status },
        validBeforeEpochMs: invitationDeadline(read, command),
        publication,
        admission,
        delivery
    };
}
