import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { EventInvitationResult } from '@shared/api/room-events/event-invitation.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { computeFriendsMutation } from '../../friends/compute-friends-mutation.ts';
import type { FriendsMutationComputed, FriendsMutationRead } from '../../friends/friends-mutation-contracts.ts';
import type { GroupMutationComputedWrite } from '../../group-state/mutation/group-mutation-contracts.ts';
import {
    computeGuestAdmissionChange,
    type GuestAdmissionChange
} from '../../group-state/mutation/membership/guest-admission-change.ts';
import type { GroupMutationInput } from '../../group-state/mutation/orchestration/compute-group-mutation.ts';
import { GROUPS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { computeViewInvalidationPublication } from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import {
    computeGuardedViewPublication,
    type GuardedViewPublication
} from '../../websocket/outbox/guarded-view-publication.ts';
import { computeAccountEventAdmission } from './account-event-admission.ts';
import { decodeInvitationRecord, invitationKey, type EventInvitationRecord } from './event-invitation-store.ts';
import type { InvitationCommand } from './invitation-command.ts';
import { invitationStamp, invitationView, memberClaim, type InvitationRead } from './read-event-invitation.ts';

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
    readonly publication: GuardedViewPublication | null;
    readonly delivery: FriendsMutationComputed | null;
    readonly admission: GroupMutationComputedWrite | null;
}

export function decideInvitation(read: InvitationRead, command: InvitationCommand): EventInvitationRecord | null {
    const { record, event, actor } = read;
    const view = invitationView(read);
    if (!view || command.capturedAtEpochMs + 120_000 <= read.now || record.expiresAtEpochMs <= read.now) {
        return null;
    }
    const { side, leader, status } = view;
    const request = command.request;
    if (request.action === 'claim') {
        const principal = request.guest?.principalId ?? actor.principalId;
        if (
            status !== 'accepted' || view.admitted || !isSameGroupRef(record.lobby, request.lobby) ||
            event.guestHosted !== !!request.guest || event.removed.includes(principal) || principal === event.organizer
        ) {
            return null;
        }
        return { ...record, claims: [...record.claims, memberClaim(actor)].sort() };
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
        case 'decline':
            return side === 'recipient' && status === 'pending'
                ? { ...record, status: request.action === 'accept' ? 'accepted' : 'declined' }
                : null;
        case 'revoke':
            return side === 'sender' && status !== 'revoked' && status !== 'declined'
                ? { ...record, status: 'revoked' }
                : null;
    }
}

export function computeEventInvitation(attempt: InvitationAttempt): InvitationOutcome {
    const { read, command } = attempt;
    const { invitationId, action } = command.request;
    const refused: InvitationOutcome = {
        result: { status: 'unavailable', invitationId },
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
        publication,
        admission,
        delivery
    };
}

function invitationFences(attempt: InvitationAttempt, read: InvitationRead) {
    const { delivery, account, guest } = attempt;
    const { sender, recipient, event, sessions, consent } = read;
    const fences = [...sender.fences, ...(recipient?.fences ?? [])];
    const lobby = delivery?.destination?.authorityGuard.entry ?? account?.read.group?.entry ?? guest?.read.group?.entry;
    for (const fence of event.fences) {
        if (!lobby || fence.namespace !== GROUPS_NAMESPACE) {
            fences.push(fence);
        }
        else if (
            fence.operation !== 'update-exact' || fence.expectedRevision !== lobby.revision || fence.key !== lobby.key
        ) {
            throw new RuntimeStateWriteConflictError();
        }
    }
    // Friend delivery owns the same lobby, session and both profiles. A second write would conflict with itself.
    if (!delivery) {
        return [...fences, ...sessions, ...consent];
    }
    const session = sessions[0];
    if (
        !delivery.session || session?.operation !== 'update-exact' || session.key !== delivery.session.entry.key ||
        session.expectedRevision !== delivery.session.entry.revision
    ) {
        throw new RuntimeStateWriteConflictError();
    }
    return fences;
}

function invitationNotices(attempt: InvitationAttempt, read: InvitationRead, after: EventInvitationRecord) {
    const { applicationId, workspaceId, groupId } = after.lobby;
    const { serviceId, traceId, retentionMs, command } = attempt;
    const facts = {
        scope: { applicationId, workspaceId },
        serviceId,
        traceId,
        retentionMs,
        createdAtEpochMs: read.now,
        changeId: computeSha256CanonicalJson({
            invitationId: after.invitationId,
            actor: command.principalId,
            requestId: command.requestId
        })
    };
    const notices = [];
    for (const [ref, party] of [[after.sender, read.sender], [after.recipient, read.recipient]] as const) {
        if (!ref || !party) {
            continue;
        }
        const principalIds = after.status === 'accepted' || read.record.status === 'accepted'
            ? party.members
            : [party.leader];
        notices.push(
            'groupId' in ref
                ? computeViewInvalidationPublication({
                    ...facts,
                    resource: 'room-access',
                    groupId: ref.groupId,
                    principalIds
                })
                : computeViewInvalidationPublication({ ...facts, resource: 'party', principalIds })
        );
    }
    if (read.event.guestHosted) {
        notices.push(
            computeViewInvalidationPublication({
                ...facts,
                resource: 'room-access',
                groupId,
                principalIds: [read.event.organizer]
            })
        );
    }
    return notices;
}

function publishInvitation(attempt: InvitationAttempt, read: InvitationRead, after: EventInvitationRecord) {
    const { before, slots } = read;
    const row = {
        ...invitationKey(after.sender, after.invitationId),
        value: JSON.stringify(decodeInvitationRecord(after)),
        expireAtTimestamp: after.expiresAtEpochMs
    };
    const guard = before
        ? { ...row, operation: 'update' as const, expectedRevision: before.revision }
        : { ...row, operation: 'insert' as const };
    const effects: RuntimeStateGuardedBatchEffect[] = invitationFences(attempt, read);
    for (const { namespace, key, entry } of slots) {
        const pointer = {
            namespace,
            key,
            effectId: namespace + ':' + key,
            value: after.invitationId,
            expireAtTimestamp: after.expiresAtEpochMs
        };
        effects.push(
            entry
                ? {
                    ...pointer,
                    operation: 'update-exact',
                    expectedRevision: entry.revision,
                    expectedValue: entry.value
                }
                : { ...pointer, operation: 'insert' }
        );
    }
    const notices = invitationNotices(attempt, read, after);
    effects.push(...notices.flatMap((notice) => notice.provenance));
    return computeGuardedViewPublication({ guard, effects }, notices.flatMap((notice) => notice.outbox));
}
