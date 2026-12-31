import type { GroupRef } from '@shared/api/group-types.ts';
import { projectRoomEventOrganizerView } from '@shared/api/room-events/room-event-organizer-view.ts';
import { projectRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { GroupMutationAuthorizationError } from '../group-state/group-mutation-authority.ts';
import type { RoomEventAuthority } from './room-event-authority.ts';
import type { RoomEventActor } from './room-event-command.ts';
import { roomEventDeadlineRoute, type RoomEventDeadline } from './room-event-deadline.ts';
import type { RoomEventRepository } from './room-event-repository.ts';

interface EventViewRead {
    readonly lobby: GroupRef;
    readonly actor: RoomEventActor;
    readonly repository: RoomEventRepository;
    readonly authority: RoomEventAuthority;
    readonly nowEpochMs: () => number;
}

interface PrivateEventRead extends EventViewRead {
    readonly courtDestinations: RoomEvent.Projection['courtDestinations'];
    readonly settle: RallarServerAppInbox.Operation<RoomEventDeadline, RoomEventDeadline>;
}

export async function readPrivateEvent(input: PrivateEventRead): Promise<RoomEvent.View | null> {
    const { lobby, actor, repository, authority, nowEpochMs, settle } = input;
    let stored = await repository.read(lobby);
    await authority.read({ ...actor, lobby }, stored?.value ?? null, nowEpochMs());
    if (!stored) {
        return null;
    }
    const now = nowEpochMs();
    let observation = await authority.recovery(stored.value, now, actor);
    if (observation?.claim && !jsonEquals(stored.value.organizerRecovery?.loss ?? null, observation.loss)) {
        // A skipped tier seen by a player must remain open if a higher-priority player arrives later.
        const command: RoomEventDeadline = {
            lobby,
            kind: 'organizer',
            causeId: 'view-' + stored.value.revision,
            dueAtEpochMs: now
        };
        const settled = await settle.submit({ command, traceId: roomEventDeadlineRoute(command).resourceId });
        if (settled.left) {
            throw new Error(settled.left.message);
        }
        stored = await repository.read(lobby);
        if (!stored) {
            return null;
        }
        await authority.read({ ...actor, lobby }, stored.value, nowEpochMs());
        observation = await authority.recovery(stored.value, nowEpochMs(), actor);
    }
    const view = projectRoomEvent(stored.value, actor.principalId, {
        nowEpochMs: nowEpochMs(),
        courtDestinations: input.courtDestinations
    });
    return observation?.claim && jsonEquals(stored.value.organizerRecovery?.loss ?? null, observation.loss)
        ? { ...view, recoveryClaim: observation.claim }
        : view;
}

export async function readOrganizerRoster(input: EventViewRead): Promise<RoomEvent.OrganizerView> {
    const { lobby, actor, repository, authority, nowEpochMs } = input;
    const stored = await repository.read(lobby);
    if (!stored || stored.value.organizerId !== actor.principalId) {
        throw new GroupMutationAuthorizationError('Only the current event organizer can read the full roster.');
    }
    const { members } = await authority.read({ ...actor, lobby }, stored.value, nowEpochMs());
    // A handover or closure may commit while the membership read is in flight.
    const current = await repository.read(lobby);
    if (!current || current.value.closed || current.value.organizerId !== actor.principalId) {
        throw new GroupMutationAuthorizationError('Organizer access has ended.');
    }
    return projectRoomEventOrganizerView(current.value, members);
}
