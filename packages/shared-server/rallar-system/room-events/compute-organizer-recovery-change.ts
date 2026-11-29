import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RoomEventMutation } from './room-event-command.ts';
import type { OrganizerRecoveryObservation } from './organizer-recovery/read-organizer-recovery.ts';

export function observeRecovery(event: RoomEvent, observation: OrganizerRecoveryObservation | null): RoomEvent {
    if (!event.organizerRecovery || !observation) return event;
    const due = observation.nextWake !== null && observation.nextWake < event.closesAt ? observation.nextWake : undefined;
    if (due === event.organizerWakeAt && jsonEquals(event.organizerRecovery.loss, observation.loss)) return event;
    const { organizerWakeAt: _previous, ...state } = event;
    return { ...state, ...(due !== undefined && { organizerWakeAt: due }), organizerRecovery: { ...event.organizerRecovery, loss: observation.loss } };
}

interface NextPlayerEvent {
    readonly before: RoomEvent | null;
    readonly input: RoomEventMutation;
    readonly nowEpochMs: number;
    readonly handoverWindowMs: number;
}

export function nextEventForPlayer({ before, input, nowEpochMs, handoverWindowMs }: NextPlayerEvent): RoomEvent {
    if (input.command.action === 'create') {
        if (before) throw new TypeError('This lobby already has an event.');
        return createRoomEvent({ lobby: input.lobby, organizerId: input.principalId, command: input.command, nowEpochMs });
    }
    if (!before) throw new TypeError('This lobby has no event.');
    return changeRoomEvent({ event: before, principalId: input.principalId, command: input.command, nowEpochMs, handoverWindowMs });
}
