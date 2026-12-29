import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import { validatedRoomEventFields } from '@shared/api/room-events/room-event-binding.ts';
import { changeRoomEvent, createRoomEvent } from '@shared/api/room-events/room-event.ts';
import { expect, it } from 'vitest';

const lobby = { applicationId: 'table', workspaceId: 'default', groupId: 'night' };
const room = { applicationId: 'cards', workspaceId: 'default', groupId: 'hand' };
const destination = { lobby, room, matchId: 'hand', courtId: 'court', occurrence: 1, activity: 'hearts', returnUrl: 'https://table.test/' };
const group = {
    ...room,
    kind: 'room',
    expiresAtEpochMs: 10000,
    eventRoom: { guestHosted: true, organizerPlaying: false, lobbyGroupId: 'night', emptyReturnWindowMs: 500, destination }
};

it('only accepts the bound application, workspace and room for an event destination', () => {
    expect(validatedRoomEventFields(group)).toEqual(['eventRoom']);
    for (const field of Object.keys(room)) {
        expect(() => validatedRoomEventFields({ ...group, [field]: 'other' })).toThrow();
    }
});

it('retains a destination only for its live occurrence', () => {
    const event = createRoomEvent({
        lobby,
        organizerId: 'host',
        guestHosted: true,
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 10000, courts: [{ groupId: 'court', capacity: 4, activity: 'hearts' }] }
    });
    const active = decodeRoomEvent({ ...event, destinations: [{ destination, grants: [] }] });
    expect(() => decodeRoomEvent({ ...active, destinations: [{ destination: { ...destination, occurrence: 2 }, grants: [] }] })).toThrow();
    const rotated = changeRoomEvent({
        event: active,
        principalId: 'host',
        nowEpochMs: 2,
        command: { action: 'release', groupId: 'court', occurrence: 1, requeue: false }
    });
    expect(rotated.destinations).toBeUndefined();
});
