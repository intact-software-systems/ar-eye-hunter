import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';

import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { sameSource } from './event-invitation-store.ts';
import type { InvitationActor } from './invitation-command.ts';
import type { InvitationRead } from './read-event-invitation.ts';

export function actorParty(read: InvitationRead) {
    return sameSource(read.actor.source, read.record.sender) ? read.sender : read.recipient;
}

export function memberClaim(actor: Pick<InvitationActor, 'source' | 'principalId'>, lobby: GroupRef) {
    return computeSha256CanonicalJson({ source: actor.source, principalId: actor.principalId, lobby });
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
    const { matchedActivity } = event.stored;
    const matchingCode = recipient && event.guestHosted && !matchedActivity
        ? computeSha256CanonicalJson({
            invitationId: record.invitationId,
            recipient: record.recipient,
            revision: record.recipientRevision
        }).slice(0, 8).toUpperCase()
        : null;
    const admitted = new Set(event.admitted);
    if (event.guestHosted) {
        admitted.add(memberClaim({ source: record.sender, principalId: sender.leader }, record.lobby));
    }
    const hasPlace = (source: InvitationActor['source'], principalId: string) =>
        admitted.has(event.guestHosted ? memberClaim({ source, principalId }, record.lobby) : principalId);
    const remaining = (source: InvitationActor['source'], members: readonly string[]) =>
        members.filter((id) => !hasPlace(source, id)).length;
    return {
        invitationId: record.invitationId,
        status: record.status,
        side,
        leader,
        matchingCode,
        ...(matchedActivity && { matchedActivity }),
        counterpart: !other || matchedActivity
            ? null
            : 'label' in other && typeof other.label === 'string'
            ? other.label
            : other.leader,
        lobby: record.lobby,
        title: event.title,
        available: event.available,
        placesNeeded: remaining(record.sender, sender.members) +
            (record.recipient && recipient ? remaining(record.recipient, recipient.members) : 0),
        observedAtEpochMs: read.now,
        expiresAtEpochMs: record.expiresAtEpochMs,
        admitted: hasPlace(actor.source, actor.principalId)
    };
}
