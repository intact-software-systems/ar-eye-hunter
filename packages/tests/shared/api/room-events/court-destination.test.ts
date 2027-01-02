import { decodeCourtDestination } from '@shared/api/room-events/court-destination.ts';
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

it('takes the fewest players of a court in its destination, or none', () => {
    const smaller = { ...destination, minimumPlayers: 2 };
    expect(decodeCourtDestination(smaller)).toEqual(smaller);
    expect(decodeCourtDestination(destination)).toEqual(destination);
    for (const minimumPlayers of [0, 1.5, '2', null]) {
        const eventRoom = { ...group.eventRoom, destination: { ...destination, minimumPlayers } };
        expect(() => validatedRoomEventFields({ ...group, eventRoom })).toThrow('Court minimum');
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
        command: { action: 'release', abandon: true, groupId: 'court', occurrence: 1, requeue: false }
    });
    expect(rotated.destinations).toBeUndefined();
});

it('requires explicitly trusted launch and return destinations', async () => {
    const { decodeGuestEventPolicy } = await import('@shared/api/room-guests/temporary-room-policy.ts');
    const config = {
        activity: 'hearts',
        destination: { applicationId: 'cards', workspaceId: 'default' },
        capacity: 4,
        protocol: 'hearts.v1',
        result: { from: 'room-save', authority: 'cards', namespace: 'cards', storeName: 'hearts' },
        launchUrl: 'https://cards.test/',
        returnUrl: 'https://table.test/'
    };
    const policy = { workspaceId: 'default', courtActivities: ['hearts'], courtDestinations: [config] };
    expect(decodeGuestEventPolicy(policy).courtDestinations).toEqual([config]);
    const smaller = { ...config, minimumPlayers: 2 };
    expect(decodeGuestEventPolicy({ ...policy, courtDestinations: [smaller] }).courtDestinations).toEqual([smaller]);
    for (const minimumPlayers of [0, 5, 1.5, true]) {
        expect(() => decodeGuestEventPolicy({ ...policy, courtDestinations: [{ ...config, minimumPlayers }] })).toThrow();
    }
    for (const launchUrl of ['http://cards.test/', 'https://user@cards.test/', 'https://cards.test/?next=other', 'https://cards.test/#redirect']) {
        expect(() => decodeGuestEventPolicy({ ...policy, courtDestinations: [{ ...config, launchUrl }] })).toThrow();
    }
    const agreement = { ...config, result: { from: 'player-agreement' } };
    expect(decodeGuestEventPolicy({ ...policy, courtDestinations: [agreement] }).courtDestinations).toEqual([agreement]);
    for (
        const result of [
            undefined,
            {},
            { from: 'players' },
            { ...agreement.result, authority: 'cards' },
            { from: 'room-save' },
            { ...config.result, storeName: '' },
            { ...config.result, extra: true }
        ]
    ) {
        expect(() => decodeGuestEventPolicy({ ...policy, courtDestinations: [{ ...config, result }] })).toThrow();
    }
});

it('keeps redeemed players until release by abandonment or accepted result and preserves their awards', async () => {
    const { projectRoomEvent } = await import('@shared/api/room-events/room-event.ts');
    const { decodeRoomEventView } = await import('@shared/api/room-events/decode-room-event-view.ts');
    const base = createRoomEvent({
        lobby,
        organizerId: 'host',
        guestHosted: true,
        nowEpochMs: 1,
        command: {
            action: 'create',
            closesAt: 10000,
            courts: [{ groupId: 'court', capacity: 4, activity: 'hearts' }, { groupId: 'board', capacity: 2, activity: 'checkers' }]
        }
    });
    const players = ['host', 'p2', 'p3', 'p4'];
    const seats = players.map((principalId) => ({ principalId, partyId: 'team', offerRevision: 2, deadline: null }));
    const grants = seats.map(({ principalId, partyId, offerRevision }, index) => ({
        principalId,
        partyId,
        offerRevision,
        clientId: 'client-' + principalId,
        issuerSessionId: 'issuer-' + principalId,
        digest: String(index).repeat(64),
        expiresAtEpochMs: 4,
        sessionId: 'session-' + principalId
    }));
    const event = decodeRoomEvent({
        ...base,
        revision: 10,
        courts: base.courts.map((court) => court.groupId === 'court' ? { ...court, seats } : court),
        destinations: [{ destination, grants }]
    });
    const removal = { principalId: 'host', nowEpochMs: 5, command: { action: 'remove', targetId: 'p2' } } as const;
    expect(() => changeRoomEvent({ ...removal, event })).toThrow(/release/i);

    const issued = grants.map((grant) => grant.principalId === 'p2' ? { ...grant, sessionId: null } : grant);
    const pending = { ...event, destinations: [{ destination, grants: issued }] };
    const remaining = changeRoomEvent({ ...removal, event: pending });
    expect(remaining.destinations?.[0]?.grants.map((grant) => grant.principalId).sort()).toEqual(['host', 'p3', 'p4']);

    const command = { action: 'release', groupId: 'court', occurrence: 1, requeue: false } as const;
    const input = { event, principalId: 'host', command, nowEpochMs: 5 };
    expect(() => changeRoomEvent(input)).toThrow();
    expect(() => changeRoomEvent({ ...input, command: { ...command, groupId: 'board', activity: 'hearts' } })).toThrow();
    const abandoned = changeRoomEvent({ ...input, command: { ...command, abandon: true } });
    expect(changeRoomEvent({ ...removal, event: abandoned }).removed).toEqual(['p2']);
    const receipt = {
        destination,
        trust: 'server-validated',
        digest: 'a'.repeat(64),
        awards: players.map((principalId, i) => ({ principalId, points: 3 - i }))
    };
    const accepted = decodeRoomEvent({ ...event, receipts: [receipt] });
    expect(() => decodeRoomEvent({ ...event, receipts: [receipt, receipt] })).toThrow();
    expect(() => decodeRoomEvent({ ...event, receipts: [{ ...receipt, trust: 'player-reported' }] })).toThrow();
    expect(() => decodeRoomEvent({ ...event, receipts: [{ ...receipt, trust: undefined }] })).toThrow();
    const collected = decodeRoomEventView(projectRoomEvent(accepted, 'host'));
    expect(collected.courts[0]?.accepted).toBe('server-validated');
    const agreed = decodeRoomEvent({ ...event, receipts: [{ ...receipt, trust: 'player-agreed' }] });
    expect(decodeRoomEventView(projectRoomEvent(agreed, 'host')).courts[0]?.accepted).toBe('player-agreed');
    expect(() => decodeRoomEventView({ ...collected, courts: [{ ...collected.courts[0], accepted: true }] })).toThrow();
    expect(() => changeRoomEvent({ ...removal, event: accepted })).toThrow(/release/i);
    const rotated = decodeRoomEvent(changeRoomEvent({ ...input, event: accepted }));
    expect(changeRoomEvent({ ...removal, event: rotated }).removed).toEqual(['p2']);
    const view = decodeRoomEventView(projectRoomEvent(rotated, 'host'));
    expect(view.eveningPoints).toBe(3);
    expect(view.courts[0]?.accepted).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain('p2');
});
