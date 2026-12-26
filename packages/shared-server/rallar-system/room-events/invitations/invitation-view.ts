import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { sameSource } from './event-invitation-store.ts';
import type { InvitationActor } from './invitation-command.ts';
import type { InvitationRead } from './read-event-invitation.ts';

export function actorParty(read: InvitationRead) {
    return sameSource(read.actor.source, read.record.sender) ? read.sender : read.recipient;
}

export function memberClaim(actor: InvitationActor) {
    return computeSha256CanonicalJson({ source: actor.source, principalId: actor.principalId });
}

export function invitationStamp({ record, slots }: InvitationRead) {
    const { sender, senderRevision, recipient, recipientRevision, eventRevision, status } = record;
    return computeSha256CanonicalJson({
        sender,
        senderRevision,
        recipient,
        recipientRevision,
        eventRevision,
        status,
        slots: slots.map((slot) => slot.invitationId)
    });
}

export function invitationView(read: InvitationRead): EventInvitationView | null {
    const { actor, record, sender, recipient, event } = read;
    const party = actorParty(read);
    const leader = party?.leader === actor.principalId;
    if (!leader && record.status !== 'accepted') {
        return null;
    }
    const side = party === sender ? 'sender' : 'recipient';
    const other = side === 'sender' ? recipient : sender;
    const matchingCode = recipient && event.guestHosted
        ? computeSha256CanonicalJson({
            invitationId: record.invitationId,
            recipient: record.recipient,
            revision: record.recipientRevision
        }).slice(0, 8).toUpperCase()
        : null;
    const admitted = new Set(event.accountMembers);
    return {
        invitationId: record.invitationId,
        status: record.status,
        side,
        leader,
        matchingCode,
        counterpart: other ? ('label' in other && typeof other.label === 'string' ? other.label : other.leader) : null,
        lobby: record.lobby,
        title: event.title,
        available: event.available,
        placesNeeded: event.guestHosted
            ? sender.members.length + (recipient?.members.length ?? 0) - 1 - record.claims.length
            : [...sender.members, ...(recipient?.members ?? [])].filter((member) => !admitted.has(member)).length,
        observedAtEpochMs: read.now,
        expiresAtEpochMs: record.expiresAtEpochMs,
        admitted: event.guestHosted
            ? (side === 'sender' && leader) || record.claims.includes(memberClaim(actor))
            : admitted.has(actor.principalId)
    };
}
