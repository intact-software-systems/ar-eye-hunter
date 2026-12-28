import { validatedRoomEventFields } from '@shared/api/room-events/room-event-binding.ts';
import { expect, it } from 'vitest';
import { decodeRoomEvent, decodeRoomEventCommand } from '@shared/api/room-events/decode-room-event.ts';
import { createRoomEvent } from '@shared/api/room-events/room-event.ts';

it('rejects inconsistent persisted room assignments and unrecognized command authority', () => {
    const event = createRoomEvent({ lobby: { applicationId: 'a', workspaceId: 'w', groupId: 'lobby' }, organizerId: 'host',
        nowEpochMs: 1, command: { action: 'create', closesAt: 100, courts: [{ groupId: 'a', capacity: 2 }] } });
    expect(decodeRoomEvent(event)).toEqual(event);
    const seat = { principalId: 'a', partyId: 'party', offerRevision: 1, deadline: 99 };
    expect(() => decodeRoomEvent({ ...event, courts: [{ ...event.courts[0], seats: [seat, seat] }] })).toThrow();
    expect(() => decodeRoomEvent({ ...event, removed: ['a'], queue: [{ id: 'party', players: ['a'] }] })).toThrow();
    expect(() => decodeRoomEventCommand({ action: 'claim', groupId: 'a', occurrence: 1, partyId: 'party', offerRevision: 1, organizerId: 'host' })).toThrow();
    expect(decodeRoomEventCommand({ action: 'release', groupId: 'a', occurrence: 1 })).toEqual({
        action: 'release', groupId: 'a', occurrence: 1, requeue: true
    });
});

it('accepts private seat bindings only once per consenting guest in a guest event', () => {
    const event = createRoomEvent({
        lobby: { applicationId: 'a', workspaceId: 'w', groupId: 'lobby' },
        organizerId: 'host',
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 100, courts: [{ groupId: 'a', capacity: 2 }] }
    });
    const guest = { principalId: 'visitor', claim: 'a'.repeat(64) };
    const stored = { ...event, guestHosted: true, guestClaims: [guest] };
    expect(decodeRoomEvent(stored)).toEqual(stored);
    expect(() => decodeRoomEvent({ ...event, guestClaims: [guest] })).toThrow();
    expect(() => decodeRoomEvent({ ...stored, guestClaims: [] })).toThrow();
    expect(() => decodeRoomEvent({ ...stored, guestClaims: [guest, { ...guest, principalId: 'other' }] })).toThrow();
    expect(() => decodeRoomEvent({ ...stored, guestClaims: [{ ...guest, claim: 'invalid' }] })).toThrow();
    expect(() => decodeRoomEvent({ ...stored, guestClaims: [{ ...guest, source: 'private' }] })).toThrow();
});

it('requires an explicit room binding before enabling organizer recovery', () => {
    const fields = { lobbyGroupId: 'lobby', organizerPlaying: false, emptyReturnWindowMs: 500 };
    const group = { kind: 'room', expiresAtEpochMs: 1000 };
    expect(validatedRoomEventFields({ ...group, eventRoom: { ...fields, recoverOrganizer: true } })).toEqual(['eventRoom']);
    expect(() => validatedRoomEventFields({ ...group, eventRoom: Object.create({ ...fields, recoverOrganizer: true }) })).toThrow();
    expect(() => validatedRoomEventFields({ ...group, eventRoom: { ...fields, recoverOrganizer: false } })).toThrow();
    expect(() => validatedRoomEventFields({ ...group, eventRoom: { ...fields, extra: true } })).toThrow();
});
