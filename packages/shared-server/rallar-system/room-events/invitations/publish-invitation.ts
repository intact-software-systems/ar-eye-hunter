import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { GROUPS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { computeViewInvalidationPublication } from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import {
    computeGuardedViewPublication,
    type GuardedViewPublication
} from '../../websocket/outbox/guarded-view-publication.ts';
import { ROOM_EVENTS_NAMESPACE } from '../room-event-repository.ts';
import { deliveryFences } from './account-delivery.ts';
import type { InvitationAttempt } from './compute-event-invitation.ts';
import {
    decodeInvitationRecord,
    invitationKey,
    isInvitationClosed,
    sameSource,
    type EventInvitationRecord,
    type InvitationSlot
} from './event-invitation-store.ts';
import { memberClaim } from './invitation-view.ts';
import type { InvitationRead } from './read-event-invitation.ts';

function invitationFences(attempt: InvitationAttempt, read: InvitationRead, after: EventInvitationRecord) {
    const { delivery, account, guest } = attempt;
    const { sender, recipient, event, sessions, consent } = read;
    const fences = [...sender.fences, ...(recipient?.fences ?? [])];
    const lobby = delivery?.destination?.authorityGuard.entry ?? account?.read.group?.entry ?? guest?.read.group?.entry;
    for (const fence of event.fences) {
        if (guest && fence.namespace === ROOM_EVENTS_NAMESPACE) {
            if (fence.operation !== 'update-exact') {
                throw new TypeError('A guest claim requires a guarded event.');
            }
            // Bind the source and its independently issued lobby credential in the same commit as the seat.
            const claim = memberClaim(read.actor, after.lobby);
            const previous = event.stored.guestClaims?.filter((row) => row.claim !== claim) ?? [];
            const matchSide = event.stored.opposingInvitationId
                ? (sameSource(read.actor.source, after.sender) ? 'a' : 'b')
                : undefined;
            const guestClaims = [...previous, {
                claim,
                principalId: guest.input.principalId,
                ...(matchSide && { matchSide })
            }];
            const value = JSON.stringify(decodeRoomEvent({ ...event.stored, guestClaims }));
            fences.push({ ...fence, value });
        }
        else if (!lobby || fence.namespace !== GROUPS_NAMESPACE) {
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
        return [...fences, ...sessions, ...(consent ? deliveryFences(consent, sender.leader, after) : [])];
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
    else if (read.recipient && isInvitationClosed(after)) {
        notices.push(computeViewInvalidationPublication({
            ...facts,
            resource: 'friends',
            scope: null,
            principalIds: [read.recipient.leader]
        }));
    }
    return notices;
}

export function publishInvitation(
    attempt: InvitationAttempt,
    read: InvitationRead,
    after: EventInvitationRecord
): GuardedViewPublication {
    return prepareInvitationPublication({
        before: read.before,
        slots: read.slots,
        after,
        fences: invitationFences(attempt, read, after),
        notices: invitationNotices(attempt, read, after)
    });
}

interface InvitationPublication {
    readonly before: InvitationRead['before'];
    readonly slots: readonly InvitationSlot[];
    readonly after: EventInvitationRecord;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
    readonly notices: ReturnType<typeof invitationNotices>;
}

/** A new matched lobby already notifies both managers through settlement of their private searches. */
export function prepareInvitationPublication(
    { before, slots, after, fences, notices }: InvitationPublication
): GuardedViewPublication {
    const row = {
        ...invitationKey(after.sender, after.invitationId),
        value: JSON.stringify(decodeInvitationRecord(after)),
        expireAtTimestamp: after.expiresAtEpochMs
    };
    const guard = before
        ? { ...row, operation: 'update' as const, expectedRevision: before.revision }
        : { ...row, operation: 'insert' as const };
    const effects = [...fences];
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
    effects.push(...notices.flatMap((notice) => notice.provenance));
    return computeGuardedViewPublication({ guard, effects }, notices.flatMap((notice) => notice.outbox));
}
