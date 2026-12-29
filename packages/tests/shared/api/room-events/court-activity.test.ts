import { expect, it } from 'vitest';

import { decodeRoomEventView } from '@shared/api/room-events/decode-room-event-view.ts';
import { decodeRoomEvent, decodeRoomEventCommand } from '@shared/api/room-events/decode-room-event.ts';
import { changeRoomEvent, createRoomEvent, projectRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';

const courts = [
    { groupId: 'first', capacity: 2, activity: 'checkers' },
    { groupId: 'second', capacity: 2, activity: 'hex' }
];

function create(settings: readonly RoomEvent.CourtSetup[] = courts) {
    return createRoomEvent({
        lobby: { applicationId: 'table', workspaceId: 'default', groupId: 'night' },
        organizerId: 'host',
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 100000, courts: settings }
    });
}

function change(event: RoomEvent, principalId: string, input: RoomEvent.Command) {
    const command = decodeRoomEventCommand(input);
    return decodeRoomEvent(changeRoomEvent({ event, principalId, command, nowEpochMs: 2 }));
}

function pair(event: RoomEvent, activity: string, [first, second]: readonly [string, string]) {
    const proposal = change(event, first, { action: 'propose', activity, partyId: first, players: [first, second] });
    const view = decodeRoomEventView(projectRoomEvent(proposal, second));
    expect(view.proposals[0].activity).toBe(activity);
    return change(proposal, second, { action: 'accept', partyId: first, proposalRevision: view.proposals[0].proposalRevision });
}

it('allocates consenting pairs to equal courts in reverse order and fences rotation', () => {
    const hex = pair(create(), 'hex', ['a', 'b']);
    const full = pair(hex, 'checkers', ['c', 'd']);
    const view = decodeRoomEventView(projectRoomEvent(full, 'a'));
    expect(view.courts[1].activity).toBe('hex');
    expect(view.offer?.groupId).toBe('second');
    expect(projectRoomEvent(full, 'c').offer?.groupId).toBe('first');
    if (!view.offer) {
        throw new Error('Missing offer');
    }
    const { groupId, occurrence, partyId, offerRevision } = view.offer;
    const offer = { groupId, occurrence, partyId, offerRevision };
    const claimed = change(full, 'a', { action: 'claim', ...offer });
    const next = change(claimed, 'host', { action: 'release', groupId: 'second', occurrence: 1, requeue: true, activity: 'checkers' });
    expect(next.courts[0]).toEqual(full.courts[0]);
    expect(next.courts[1]).toMatchObject({ occurrence: 2, seats: [], activity: 'checkers' });
    expect(next.queue).toEqual([{ id: 'a', players: ['a'], activity: 'hex' }]);
    expect(() => change(next, 'a', { action: 'claim', ...offer })).toThrow();
});

it('requires a supported choice and sufficient capacity only on selected courts', () => {
    const propose = { action: 'propose', partyId: 'one', players: ['a'] } as const;
    const ordinary = create([{ groupId: 'plain', capacity: 2 }]);
    expect(change(ordinary, 'a', propose).courts[0].seats).toHaveLength(1);
    expect(decodeRoomEvent(ordinary)).toStrictEqual(ordinary);
    expect(() => change(ordinary, 'a', { ...propose, activity: 'hex' })).toThrow();
    expect(() => change(create(), 'a', propose)).toThrow();
    expect(() => change(create(), 'a', { ...propose, activity: 'hex-blitz' })).toThrow();
    const one = create([courts[0], { ...courts[1], capacity: 1 }]);
    expect(() => change(one, 'a', { ...propose, activity: 'hex', players: ['a', 'b'] })).toThrow();
    expect(() => create([courts[0], { groupId: 'plain', capacity: 2 }])).toThrow();
});

it('rejects activity creation outside the configured guest ingress and corrupted stored choices', () => {
    expect(() => decodeRoomEventCommand({ action: 'create', closesAt: 90000, courts })).toThrow();
    const event = create();
    expect(() => decodeRoomEvent({ ...event, activities: ['checkers'] })).toThrow();
    expect(() => decodeRoomEvent({ ...event, queue: [{ id: 'one', players: ['a'] }] })).toThrow();
    expect(() => decodeRoomEventView({ ...projectRoomEvent(event, 'a'), matchedActivity: 'checkers' })).toThrow();
    const release = { action: 'release', groupId: 'second', occurrence: 1, requeue: false } as const;
    expect(() => change(event, 'host', { ...release, activity: 'hex-blitz' })).toThrow();
    expect(() => change(event, 'a', { ...release, activity: 'checkers' })).toThrow();
});
