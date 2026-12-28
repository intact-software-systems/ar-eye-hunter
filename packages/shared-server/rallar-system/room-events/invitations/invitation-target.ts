import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import {
    readAccountParty,
    readFriendConsent,
    readFriendParty,
    type AccountParty,
    type FriendConsent
} from './account-party.ts';
import type { EventInvitationService } from './event-invitation-service.ts';
import {
    GUEST_INVITATION_LIFETIME_MS,
    readEventInvitation,
    sameSource,
    type EventInvitationRecord
} from './event-invitation-store.ts';
import {
    readGuestParty,
    readInvitationEvent,
    type GuestPartyAuthority,
    type InvitationEventAuthority
} from './invitation-authority.ts';
import type { InvitationActor, InvitationCommand } from './invitation-command.ts';

export interface InvitationTargetRead {
    readonly before: RuntimeStateEntry | null;
    readonly record: EventInvitationRecord;
    readonly sender: GuestPartyAuthority | AccountParty;
    readonly event: InvitationEventAuthority;
    readonly consent: FriendConsent | null;
}

export async function readSource(deps: EventInvitationService.Dependencies, source: GroupRef | PartyRef, now: number) {
    return 'partyId' in source ? readAccountParty(deps, source) : readGuestParty(deps, source, now);
}

export interface InvitationTarget {
    readonly actor: InvitationActor;
    readonly invitationId: string;
    readonly now: number;
    readonly command: InvitationCommand | null;
}

async function readOpening(
    deps: EventInvitationService.Dependencies,
    command: InvitationCommand,
    now: number
): Promise<InvitationTargetRead | null> {
    const { source, principalId, request, requestId, capturedAtEpochMs } = command;
    if (request.action !== 'open' && request.action !== 'invite') {
        return null;
    }
    if (!isSameGroupScope(request.lobby, source) || (request.action === 'open') !== ('groupId' in source)) {
        return null;
    }
    const sender = await readSource(deps, source, now);
    if (!sender || sender.leader !== principalId) {
        return null;
    }
    const event = await readInvitationEvent(deps, request.lobby, now);
    if (!event || event.stored.opposingInvitationId || event.guestHosted !== ('groupId' in source)) {
        return null;
    }
    let recipient: PartyRef | null = null;
    let consent: FriendConsent | null = null;
    if (request.action === 'invite') {
        if (event.organizer !== principalId || request.recipientId === principalId) {
            return null;
        }
        consent = await readFriendConsent(deps, principalId, request.recipientId);
        if (!consent) {
            return null;
        }
        const { applicationId, workspaceId } = source;
        recipient = await readFriendParty(deps, { applicationId, workspaceId }, request.recipientId);
        if (!recipient) {
            return null;
        }
    }
    const record: EventInvitationRecord = {
        invitationId: request.invitationId,
        requestId,
        sender: source,
        recipient,
        senderRevision: sender.revision,
        recipientRevision: null,
        eventRevision: event.revision,
        lobby: request.lobby,
        organizerSessionId: request.action === 'open' ? request.organizerSessionId : command.sessionId,
        status: recipient ? 'pending' : 'pairing',
        claims: [],
        expiresAtEpochMs: capturedAtEpochMs + (recipient ? deps.friendLifetimeMs : GUEST_INVITATION_LIFETIME_MS)
    };
    return { record, sender, event, before: null, consent };
}

export async function readTarget(
    deps: EventInvitationService.Dependencies,
    target: InvitationTarget
): Promise<InvitationTargetRead | null> {
    const { actor, now, command, invitationId } = target;
    const stored = await readEventInvitation(deps.runtime, actor.source, invitationId);
    const action = command?.request.action;
    if (command && (action === 'open' || action === 'invite')) {
        return stored ? null : readOpening(deps, command, now);
    }
    if (!stored || stored.value.expiresAtEpochMs <= now) {
        return null;
    }
    const { value, entry } = stored;
    const offering = action === 'offer';
    if (
        offering &&
        (value.status !== 'pairing' || 'partyId' in actor.source || 'partyId' in value.sender ||
            sameSource(actor.source, value.sender))
    ) {
        return null;
    }
    const recipient = offering ? actor.source : value.recipient;
    if (!sameSource(actor.source, value.sender) && (!recipient || !sameSource(actor.source, recipient))) {
        return null;
    }
    const [sender, event] = await Promise.all([
        readSource(deps, value.sender, now),
        readInvitationEvent(deps, value.lobby, now)
    ]);
    if (
        !sender || !event ||
        (event.stored.opposingInvitationId && event.stored.opposingInvitationId !== invitationId) ||
        sender.revision !== value.senderRevision || event.revision !== value.eventRevision
    ) {
        return null;
    }
    return { record: { ...value, recipient }, sender, event, before: entry, consent: null };
}
