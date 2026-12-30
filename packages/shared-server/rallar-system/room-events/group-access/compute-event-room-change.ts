import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { Group, GroupRef } from '@shared/api/group-types.ts';
import type { CourtDestination } from '@shared/api/room-events/court-destination.ts';
import type { RoomEventBinding } from '@shared/api/room-events/room-event-binding.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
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
    | { readonly kind: 'open'; readonly destination?: CourtDestination; readonly capacity: number; }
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
    const binding: RoomEventBinding = {
        ...(change.kind === 'open' && change.destination && { destination: change.destination }),
        ...((input.after.guestHosted || change.kind === 'open' && change.destination) && { guestHosted: true }),
        ...(input.after.opposingInvitationId && { opposing: true }),
        ...(input.after.organizerRecovery && { recoverOrganizer: true }),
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
        return publishEventGroup(data, attachLobby(read, binding, input.after));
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

function attachLobby(read: GroupMutationRead, binding: RoomEventBinding, event: RoomEvent): Group {
    const stored = read.group?.value;
    if (
        !stored || stored.eventRoom || read.tournamentCompetitors !== null || stored.kind !== 'room' ||
        stored.status !== 'active' || stored.temporaryPlayerRoom ||
        stored.ownerPrincipalId !== event.organizerId ||
        (stored.expiresAtEpochMs !== null && stored.expiresAtEpochMs < event.closesAt)
    ) {
        throw new TypeError('Event creation requires an available organizer-owned lobby.');
    }
    const { [GROUP_RETENTION_METADATA_KEY]: _independentRoomRetention, ...metadata } = stored.metadata;
    return {
        ...stored,
        metadata,
        emptySinceEpochMs: null,
        joinMode: 'invite-only',
        expiresAtEpochMs: event.closesAt,
        eventRoom: binding
    };
}
