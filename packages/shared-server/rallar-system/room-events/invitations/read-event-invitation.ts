import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { readAccountParty, readFriendConsent, readFriendParty, type AccountParty } from './account-party.ts';
import type { EventInvitationService } from './event-invitation-service.ts';
import {
    readEventInvitation,
    readInvitationSlot,
    sameSource,
    type EventInvitationRecord,
    type InvitationSlot
} from './event-invitation-store.ts';
import {
    readGuestParty,
    readInvitationEvent,
    type GuestPartyAuthority,
    type InvitationEventAuthority
} from './invitation-authority.ts';
import type { InvitationActor, InvitationCommand } from './invitation-command.ts';

export interface InvitationRead {
    readonly actor: InvitationActor;
    readonly now: number;
    readonly before: RuntimeStateEntry | null;
    readonly record: EventInvitationRecord;
    readonly sender: GuestPartyAuthority | AccountParty;
    readonly recipient: GuestPartyAuthority | AccountParty | null;
    readonly event: InvitationEventAuthority;
    readonly slots: readonly InvitationSlot[];
    readonly sessions: readonly RuntimeStateGuardedBatchEffect[];
    readonly consent: readonly RuntimeStateGuardedBatchEffect[];
}

async function readSource(deps: EventInvitationService.Dependencies, source: GroupRef | PartyRef, now: number) {
    return 'partyId' in source ? readAccountParty(deps, source) : readGuestParty(deps, source, now);
}

async function readSession(deps: EventInvitationService.Dependencies, actor: InvitationActor, now: number) {
    const session = await deps.authSessions.findSessionBySessionIdEntry(actor.sessionId);
    if (
        !session || session.value.clientId !== actor.principalId || session.value.sessionId !== actor.sessionId ||
        session.value.issuedAtEpochMs > now || session.value.expiresAtEpochMs <= now
    ) {
        return null;
    }
    const guest = session.value.guestRoom;
    if ('groupId' in actor.source ? !guest || !isSameGroupRef(guest, actor.source) : !!guest) {
        return null;
    }
    return fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, session.entry);
}

interface InvitationTarget {
    readonly actor: InvitationActor;
    readonly invitationId: string;
    readonly now: number;
    readonly command: InvitationCommand | null;
}

async function readOpening(deps: EventInvitationService.Dependencies, command: InvitationCommand, now: number) {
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
    if (!event || event.guestHosted !== ('groupId' in source)) {
        return null;
    }
    let recipient: PartyRef | null = null;
    let consent: readonly RuntimeStateGuardedBatchEffect[] | null = [];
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
        expiresAtEpochMs: capturedAtEpochMs + (recipient ? deps.friendLifetimeMs : 900_000)
    };
    return { record, sender, event, before: null, consent };
}

async function readTarget(deps: EventInvitationService.Dependencies, target: InvitationTarget) {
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
    if (!sender || !event || sender.revision !== value.senderRevision || event.revision !== value.eventRevision) {
        return null;
    }
    return { record: { ...value, recipient }, sender, event, before: entry, consent: null };
}

async function readSessions(
    deps: EventInvitationService.Dependencies,
    target: InvitationTarget,
    input: { record: EventInvitationRecord; event: InvitationEventAuthority; }
) {
    const { actor, now } = target;
    const { record, event } = input;
    const session = await readSession(deps, actor, now);
    if (!session) {
        return null;
    }
    if (!event.guestHosted && actor.sessionId === record.organizerSessionId) {
        return [session];
    }
    const organizer = await readSession(deps, {
        source: event.guestHosted ? record.lobby : record.sender,
        sessionId: record.organizerSessionId,
        principalId: event.organizer
    }, now);
    return organizer ? [session, organizer] : null;
}

export async function readInvitation(
    deps: EventInvitationService.Dependencies,
    target: InvitationTarget
): Promise<InvitationRead | null> {
    const { actor, now, command } = target;
    if (!deps.scopes.some((scope) => isSameGroupScope(scope, actor.source))) {
        return null;
    }
    const captured = await readTarget(deps, target);
    if (!captured) {
        return null;
    }
    const { record, sender, event, before } = captured;
    const [sessions, recipient, first, second] = await Promise.all([
        readSessions(deps, target, captured),
        record.recipient ? readSource(deps, record.recipient, now) : null,
        readInvitationSlot(deps.runtime, record.sender),
        record.recipient ? readInvitationSlot(deps.runtime, record.recipient) : null
    ]);
    if (!sessions || record.expiresAtEpochMs <= now || event.guestHosted !== ('groupId' in record.sender)) {
        return null;
    }
    if (
        record.recipient &&
        (!recipient || (record.recipientRevision !== null && recipient.revision !== record.recipientRevision))
    ) {
        return null;
    }
    if (command?.request.action === 'invite' && recipient?.leader !== command.request.recipientId) {
        return null;
    }
    if (!event.guestHosted && (event.organizer !== sender.leader || !recipient)) {
        return null;
    }
    const consent = captured.consent ?? (!event.guestHosted && recipient
        ? await readFriendConsent(deps, sender.leader, recipient.leader)
        : []);
    if (!consent) {
        return null;
    }
    const slots = second ? [first, second] : [first];
    const current = { ...record, recipientRevision: recipient?.revision ?? null };
    const read = { actor, now, before, record: current, sender, recipient, event, slots, sessions, consent };
    if (!actorParty(read)?.members.includes(actor.principalId)) {
        return null;
    }
    return await slotsAvailable(deps, read, command) ? read : null;
}

async function slotsAvailable(
    deps: EventInvitationService.Dependencies,
    read: InvitationRead,
    command: InvitationCommand | null
) {
    const { before, slots, actor, record, now } = read;
    for (const slot of slots) {
        const binding = !before || (slot === slots[1] && command?.request.action === 'offer');
        if (!binding) {
            if (slot.invitationId !== record.invitationId) {
                return false;
            }
            continue;
        }
        if (!slot.invitationId) {
            continue;
        }
        const previous = await readEventInvitation(deps.runtime, actor.source, slot.invitationId);
        if (
            previous && previous.value.status !== 'revoked' && previous.value.status !== 'declined' &&
            previous.value.expiresAtEpochMs > now && await stillShared(deps, previous.value, now)
        ) {
            return false;
        }
    }
    return true;
}

async function stillShared(deps: EventInvitationService.Dependencies, record: EventInvitationRecord, now: number) {
    const event = await readInvitationEvent(deps, record.lobby, now);
    if (!event || event.revision !== record.eventRevision) {
        return false;
    }
    const sender = await readSource(deps, record.sender, now);
    if (!sender || sender.revision !== record.senderRevision) {
        return false;
    }
    const session = await readSession(deps, {
        principalId: event.organizer,
        sessionId: record.organizerSessionId,
        source: event.guestHosted ? record.lobby : record.sender
    }, now);
    if (!session) {
        return false;
    }
    if (!record.recipient) {
        return true;
    }
    const recipient = await readSource(deps, record.recipient, now);
    return recipient?.revision === record.recipientRevision &&
        (event.guestHosted || !!await readFriendConsent(deps, sender.leader, recipient.leader));
}

function actorParty(read: InvitationRead) {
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
        placesNeeded: sender.members.length + (recipient?.members.length ?? 0) - 1 - record.claims.length,
        expiresAtEpochMs: record.expiresAtEpochMs,
        admitted: (side === 'sender' && leader) || record.claims.includes(memberClaim(actor))
    };
}
