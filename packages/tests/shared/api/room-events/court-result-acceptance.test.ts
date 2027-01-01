import { expect, it } from 'vitest';

import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import { acceptCourtResult } from '@shared/api/room-events/room-event-courts.ts';
import { changeRoomEvent, createRoomEvent, projectRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';

const lobby = { applicationId: 'night', workspaceId: 'default', groupId: 'evening' };

function createEvening(courts: readonly RoomEvent.CourtSetup[]) {
    return createRoomEvent({
        lobby,
        organizerId: 'host',
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 1000, claimWindowMs: 100, courts }
    });
}

function change(event: RoomEvent, principalId: string, command: RoomEvent.Command, nowEpochMs = 10) {
    return decodeRoomEvent(changeRoomEvent({ event, principalId, nowEpochMs, command }));
}

/** Every named player joins one Trivia party. */
function join(event: RoomEvent, players: readonly string[], nowEpochMs = 10) {
    const [first, ...others] = players;
    const proposed = change(event, first, { action: 'propose', activity: 'trivia', partyId: 'with-' + first, players }, nowEpochMs);
    return others.reduce((current, player) => {
        const { proposalRevision } = current.proposals.find(({ id }) => id === 'with-' + first)!;
        return change(current, player, { action: 'accept', partyId: 'with-' + first, proposalRevision }, nowEpochMs);
    }, proposed);
}

function claim(event: RoomEvent, player: string, nowEpochMs = 10) {
    const { deadline, ...offer } = projectRoomEvent(event, player).offer!;
    return change(event, player, { action: 'claim', ...offer }, nowEpochMs);
}

/** The result of the first Trivia round, which the host and a friend played. */
function accept(event: RoomEvent, nowEpochMs = 20) {
    return decodeRoomEvent(acceptCourtResult(event, {
        destination: {
            lobby,
            room: { ...lobby, applicationId: 'party', groupId: 'match' },
            courtId: 'party',
            occurrence: 1,
            matchId: 'match',
            activity: 'trivia',
            returnUrl: 'https://night.test/'
        },
        digest: 'a'.repeat(64),
        idempotencyKey: 'match',
        finishedAtEpochMs: 15,
        awards: [{ principalId: 'host', points: 1 }, { principalId: 'friend', points: 0 }]
    }, nowEpochMs));
}

const trivia = { groupId: 'party', activity: 'trivia', capacity: 6 };

function seatPlayers(event: RoomEvent) {
    return claim(claim(join(join(event, ['host']), ['friend']), 'host'), 'friend');
}

it('offers the next round first to the people whose seats were unclaimed when the result was accepted', () => {
    const outstanding = join(join(seatPlayers(createEvening([trivia])), ['first']), ['second', 'third']);
    const accepted = accept(outstanding);
    expect(accepted.revision).toBe(outstanding.revision + 1);
    expect(accepted.courts[0].seats.map(({ principalId }) => principalId)).toEqual(['host', 'friend']);
    expect(accepted.courts[0].occurrence).toBe(1);

    const waiting = join(accepted, ['l1', 'l2', 'l3', 'l4'], 21);
    expect(projectRoomEvent(waiting, 'first')).toMatchObject({ offer: null, queuePosition: 1 });
    expect(projectRoomEvent(waiting, 'third')).toMatchObject({ offer: null, queuePosition: 2 });
    expect(projectRoomEvent(waiting, 'l1')).toMatchObject({ offer: null, queuePosition: 3 });

    const next = change(waiting, 'host', { action: 'release', groupId: 'party', occurrence: 1, requeue: false }, 21);
    for (const player of ['first', 'second', 'third']) {
        expect(projectRoomEvent(next, player)).toMatchObject({ offer: { groupId: 'party', occurrence: 2, deadline: 121 }, queue: null });
    }
    expect(projectRoomEvent(next, 'l1')).toMatchObject({ offer: null, queuePosition: 1 });
});

it('requeues only the unclaimed players of a party and reunites it when a rotated table requeues its players', () => {
    const evening = createEvening([trivia, { groupId: 'cards', activity: 'hearts', capacity: 6 }]);
    const accepted = accept(claim(join(seatPlayers(evening), ['second', 'third']), 'second'));
    expect(accepted.courts[0].seats.map(({ principalId }) => principalId)).toEqual(['host', 'friend', 'second']);
    expect(accepted.queue).toEqual([{ id: 'with-second', activity: 'trivia', players: ['third'] }]);

    const rotated = change(accepted, 'host', { action: 'release', groupId: 'party', occurrence: 1, requeue: true, activity: 'hearts' }, 21);
    expect(rotated.queue).toEqual([
        { id: 'with-second', activity: 'trivia', players: ['second', 'third'] },
        { id: 'with-host', activity: 'trivia', players: ['host'] },
        { id: 'with-friend', activity: 'trivia', players: ['friend'] }
    ]);
});

it('offers a requeued player a free seat at another table of the same game at once', () => {
    const outstanding = join(seatPlayers(createEvening([trivia, { ...trivia, groupId: 'spare' }])), ['first']);
    expect(projectRoomEvent(accept(outstanding), 'first')).toMatchObject({ offer: { groupId: 'spare', deadline: 120 }, queue: null });
});

it('does not requeue a seat whose claim window ended before the result was accepted', () => {
    const accepted = accept(join(seatPlayers(createEvening([trivia])), ['absent']), 110);
    expect(projectRoomEvent(accepted, 'absent', 110)).toMatchObject({ offer: null, queue: null, lastExpiredOffer: { groupId: 'party' } });
});

it('changes no seat or queue of a full table', () => {
    const event = createEvening([{ groupId: 'party', activity: 'trivia', capacity: 2 }]);
    const waiting = join(seatPlayers(event), ['later']);
    const { courts, queue } = accept(waiting);
    expect({ courts, queue }).toEqual({ courts: waiting.courts, queue: waiting.queue });
});

it('forgets a launch of another table whose last offer ends as the result is accepted', () => {
    const seated = join(seatPlayers(createEvening([trivia, { groupId: 'cards', activity: 'hearts', capacity: 4 }])), ['first']);
    const offered = change(seated, 'late', { action: 'propose', activity: 'hearts', partyId: 'with-late', players: ['late'] });
    const left = decodeRoomEvent({
        ...offered,
        destinations: [{
            destination: {
                lobby,
                room: { ...lobby, applicationId: 'cards', groupId: 'hand' },
                courtId: 'cards',
                occurrence: 1,
                matchId: 'hand',
                activity: 'hearts',
                returnUrl: 'https://night.test/'
            },
            grants: []
        }]
    });
    const accepted = accept(left, 110);
    expect(accepted.courts[1]).toMatchObject({ occurrence: 2, seats: [] });
    expect(accepted.destinations).toBeUndefined();
});
