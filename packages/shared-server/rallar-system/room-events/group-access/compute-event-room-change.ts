import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toRoomGuestInvitation } from '@shared/api/room-guests/invitation.ts';
import { computeCreate } from '../../group-state/mutation/aggregate/create-initial-group-mutation.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '../../group-state/mutation/group-mutation-contracts.ts';
import { auditStamp } from '../../group-state/mutation/group-mutation-result.ts';
import { computeEventParticipantChange } from './compute-event-participant-change.ts';
import type { EventRoomAccessEffects } from './event-room-access-effects.ts';
import { publishEventGroup } from './publish-event-group.ts';
import { transferEventRoom } from './transfer-event-room.ts';

export type RoomChange =
    | { readonly kind: 'handover'; readonly priorOrganizer: string; }
    | { readonly kind: 'open'; readonly capacity: number; }
    | { readonly kind: 'attach' | 'close'; }
    | { readonly kind: 'rotate'; readonly verifier: string; }
    | { readonly kind: 'admit' | 'release' | 'remove'; readonly principal: string; };

export interface RoomChangeRead {
    readonly ref: GroupRef;
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
}

export function computeEventRoomChange(
    input: EventRoomAccessEffects.Input,
    change: RoomChange,
    data: RoomChangeRead
): GroupMutationComputed | null {
    const { command, read, facts } = data;
    const binding = {
        ...(input.after.guestHosted && { guestHosted: true as const }),
        ...(input.after.organizerRecovery && { recoverOrganizer: true as const }),
        lobbyGroupId: input.lobbyRef.groupId,
        organizerPlaying: false,
        emptyReturnWindowMs: input.after.emptyReturnWindowMs
    };
    if (change.kind === 'open' && command.operation === 'createGroup') {
        return computeCreate({ command, read, facts, eventBinding: binding });
    }
    const stored = read.group?.value;
    if (!stored) {
        if (input.after.closed) {
            return null;
        }
        throw new TypeError('Event room is unavailable.');
    }
    if (change.kind === 'attach') {
        if (
            stored.eventRoom || stored.kind !== 'room' || stored.status !== 'active' || stored.temporaryPlayerRoom ||
            stored.ownerPrincipalId !== input.after.organizerId ||
            (stored.expiresAtEpochMs !== null && stored.expiresAtEpochMs < input.after.closesAt)
        ) {
            throw new TypeError('Event creation requires an available organizer-owned lobby.');
        }
        const { [GROUP_RETENTION_METADATA_KEY]: _independentRoomRetention, ...metadata } = stored.metadata;
        return publishEventGroup(data, {
            ...stored,
            metadata,
            emptySinceEpochMs: null,
            joinMode: 'invite-only',
            expiresAtEpochMs: input.after.closesAt,
            eventRoom: binding
        });
    }
    if (!stored.eventRoom || stored.eventRoom.lobbyGroupId !== binding.lobbyGroupId) {
        throw new TypeError('Room belongs to another event.');
    }
    if (change.kind === 'handover') {
        return transferEventRoom(input, data);
    }
    if (change.kind === 'close') {
        const { guestInvitation: _retired, ...group } = stored;
        return publishEventGroup(data, {
            ...group,
            status: 'archived',
            archived: auditStamp(command, facts, undefined),
            deleted: null
        });
    }
    if (change.kind === 'rotate') {
        return publishEventGroup(data, {
            ...stored,
            guestInvitation: toRoomGuestInvitation(change.verifier, facts.attemptAtEpochMs)
        });
    }
    if (!('principal' in change)) {
        throw new TypeError('Invalid event room change.');
    }
    return computeEventParticipantChange(input, change, data);
}
