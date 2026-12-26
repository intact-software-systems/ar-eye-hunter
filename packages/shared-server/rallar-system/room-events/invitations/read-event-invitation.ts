import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { readDeliveredConsent } from './account-delivery.ts';
import type { AccountParty } from './account-party.ts';
import type { EventInvitationService } from './event-invitation-service.ts';
import {
    isInvitationClosed,
    readEventInvitation,
    readInvitationSlot,
    type EventInvitationRecord,
    type InvitationSlot
} from './event-invitation-store.ts';
import {
    readGuestParty,
    readInvitationEvent,
    type GuestPartyAuthority
} from './invitation-authority.ts';
import type { InvitationActor, InvitationCommand } from './invitation-command.ts';
import { readInvitationSession, readOrganizerSession, readSessions } from './invitation-sessions.ts';
import { readSource, readTarget, type InvitationTarget, type InvitationTargetRead } from './invitation-target.ts';
import { actorParty } from './invitation-view.ts';

export interface InvitationRead extends InvitationTargetRead {
    readonly actor: InvitationActor;
    readonly now: number;
    readonly recipient: GuestPartyAuthority | AccountParty | null;
    readonly slots: readonly InvitationSlot[];
    readonly sessions: readonly RuntimeStateGuardedBatchEffect[];
    readonly sessionExpiryEpochMs: number;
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
    const { record, sender, event } = captured;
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
        ? await readDeliveredConsent(deps, record, { sender: sender.leader, recipient: recipient.leader })
        : null);
    if (!event.guestHosted && !consent) {
        return null;
    }
    const read: InvitationRead = {
        ...captured,
        actor,
        now,
        record: { ...record, recipientRevision: recipient?.revision ?? null },
        recipient,
        slots: second ? [first, second] : [first],
        sessions: sessions.map((session) => session.fence),
        sessionExpiryEpochMs: Math.min(...sessions.map((session) => session.expiresAtEpochMs)),
        consent
    };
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
        if (await slotOccupied(deps, slot, { actor, now })) {
            return false;
        }
    }
    return true;
}

async function slotOccupied(
    deps: EventInvitationService.Dependencies,
    slot: InvitationSlot,
    { actor, now }: Pick<InvitationTarget, 'actor' | 'now'>
) {
    if (!slot.invitationId) {
        return false;
    }
    const previous = await readEventInvitation(deps.runtime, actor.source, slot.invitationId);
    return !!previous && !isInvitationClosed(previous.value) && previous.value.expiresAtEpochMs > now &&
        await stillShared(deps, previous.value, now);
}

export interface GatheringManager extends InvitationActor {
    readonly source: GroupRef;
}
export interface GatheringAuthority extends GuestPartyAuthority {
    readonly available: boolean;
    readonly slot: InvitationSlot;
}

export async function readAvailableGathering(
    deps: EventInvitationService.Dependencies,
    actor: GatheringManager,
    now: number
): Promise<GatheringAuthority | null> {
    const { source } = actor;
    if (!deps.scopes.some((scope) => isSameGroupScope(scope, source))) {
        return null;
    }
    const [party, session] = await Promise.all([
        readGuestParty(deps, source, now),
        readInvitationSession(deps, actor, now)
    ]);
    if (!party || !session || party.leader !== actor.principalId) {
        return null;
    }
    // Invitation binding always fences the same source group. Read its slot after acquiring that revision.
    const slot = await readInvitationSlot(deps.runtime, source);
    return {
        ...party,
        slot,
        available: !await slotOccupied(deps, slot, { actor, now }),
        validBeforeEpochMs: Math.min(party.validBeforeEpochMs, session.expiresAtEpochMs),
        fences: [...party.fences, session.fence]
    };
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
    const session = await readOrganizerSession(deps, { record, event }, now);
    if (!session) {
        return false;
    }
    if (!record.recipient) {
        return true;
    }
    const recipient = await readSource(deps, record.recipient, now);
    return recipient?.revision === record.recipientRevision &&
        (event.guestHosted ||
            !!await readDeliveredConsent(deps, record, { sender: sender.leader, recipient: recipient.leader }));
}
