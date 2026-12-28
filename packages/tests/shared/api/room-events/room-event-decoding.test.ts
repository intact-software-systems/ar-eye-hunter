import { expect, it } from 'vitest';

import { decodeRoomEvent, decodeRoomEventCommand } from '@shared/api/room-events/decode-room-event.ts';
import { validatedRoomEventFields } from '@shared/api/room-events/room-event-binding.ts';
import {
    changeRoomEvent,
    createRoomEvent,
    projectRoomEvent
} from '@shared/api/room-events/room-event.ts';

it('rejects inconsistent persisted room assignments and unrecognized command authority', () => {
    const event = createRoomEvent({
        lobby: { applicationId: 'a', workspaceId: 'w', groupId: 'lobby' },
        organizerId: 'host',
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 100, courts: [{ groupId: 'a', capacity: 2 }] }
    });
    expect(decodeRoomEvent(event)).toEqual(event);
    const seat = { principalId: 'a', partyId: 'party', offerRevision: 1, deadline: 99 };
    expect(() => decodeRoomEvent({ ...event, courts: [{ ...event.courts[0], seats: [seat, seat] }] })).toThrow();
    expect(() => decodeRoomEvent({ ...event, removed: ['a'], queue: [{ id: 'party', players: ['a'] }] })).toThrow();
    expect(() => decodeRoomEventCommand({ action: 'claim', groupId: 'a', occurrence: 1, partyId: 'party', offerRevision: 1, organizerId: 'host' })).toThrow();
    expect(decodeRoomEventCommand({ action: 'release', groupId: 'a', occurrence: 1 })).toEqual({
        action: 'release',
        groupId: 'a',
        occurrence: 1,
        requeue: true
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

it('keeps the exact matched invitation and sides private, including through a guest device transfer', () => {
    const command = { action: 'create', closesAt: 100, courts: [{ groupId: 'a', capacity: 2 }] } as const;
    const event = createRoomEvent({
        lobby: { applicationId: 'a', workspaceId: 'w', groupId: 'lobby' },
        organizerId: 'host',
        guestHosted: true,
        nowEpochMs: 1,
        command
    });
    const host = { principalId: 'host', claim: 'a'.repeat(64), matchSide: 'a' };
    const visitor = { principalId: 'guest', claim: 'b'.repeat(64), matchSide: 'b' };
    const opposingInvitationId = 'c'.repeat(64);
    const guestClaims = [host, visitor];
    const matched = { ...event, opposingInvitationId, matchedActivity: 'rotation', guestClaims };
    expect(projectRoomEvent(event, 'host')).not.toHaveProperty('matchedActivity');
    expect(() => decodeRoomEvent({ ...event, opposingInvitationId, guestClaims })).toThrow();
    expect(() => decodeRoomEvent({ ...event, matchedActivity: 'rotation' })).toThrow();
    expect(() => decodeRoomEvent({ ...matched, matchedActivity: 'wrong/scope' })).toThrow();
    const stored = decodeRoomEvent(matched);
    expect(stored).toEqual(matched);
    for (const { principalId } of guestClaims) {
        const projected = projectRoomEvent(stored, principalId);
        expect(projected).not.toHaveProperty('guestClaims');
        expect(projected).not.toHaveProperty('opposingInvitationId');
    }
    expect(() => decodeRoomEventCommand({ ...command, opposingInvitationId })).toThrow();
    expect(() => decodeRoomEvent({ ...event, opposingInvitationId })).toThrow();
    expect(() => decodeRoomEvent({ ...event, guestClaims })).toThrow();
    expect(() => decodeRoomEvent({ ...matched, opposingInvitationId: 'bad' })).toThrow();
    expect(() => decodeRoomEvent({ ...matched, guestClaims: [visitor] })).toThrow();
    expect(() => decodeRoomEvent({ ...matched, guestClaims: [host, { ...visitor, principalId: 'host' }] })).toThrow();
    expect(() => decodeRoomEvent({ ...matched, guestClaims: [host, { ...visitor, matchSide: 'c' }] })).toThrow();
    expect(() => decodeRoomEvent({ ...matched, guestClaims: [host, { principalId: 'guest', claim: visitor.claim }] })).toThrow();

    const transferDigest = 'd'.repeat(64);
    const waiting = { ...stored, queue: [{ id: 'party', players: ['guest'] }] };
    const issued = changeRoomEvent({
        event: waiting,
        principalId: 'guest',
        nowEpochMs: 2,
        command: { action: 'issue-transfer', transferDigest, windowMs: 50 }
    });
    const moved = changeRoomEvent({
        event: issued,
        principalId: 'device',
        nowEpochMs: 3,
        command: { action: 'redeem-transfer', transferDigest }
    });
    expect(decodeRoomEvent(moved).guestClaims).toEqual([host, { ...visitor, principalId: 'device' }]);
    expect(projectRoomEvent(decodeRoomEvent(moved), 'device')).toMatchObject({ matchedActivity: 'rotation' });
});

it('admits only an explicit opposing guest binding with no generic invitation', () => {
    const eventRoom = { lobbyGroupId: 'lobby', organizerPlaying: false, emptyReturnWindowMs: 500, guestHosted: true, opposing: true };
    const group = { kind: 'room', expiresAtEpochMs: 1000, eventRoom };
    expect(validatedRoomEventFields(group)).toEqual(['eventRoom']);
    expect(() => validatedRoomEventFields({ ...group, guestInvitation: { verifier: 'a'.repeat(64), expiresAtEpochMs: 1000 } })).toThrow();
    expect(() => validatedRoomEventFields({ ...group, eventRoom: { ...eventRoom, guestHosted: undefined } })).toThrow();
    expect(() => validatedRoomEventFields({ ...group, eventRoom: { ...eventRoom, opposing: false } })).toThrow();
});
