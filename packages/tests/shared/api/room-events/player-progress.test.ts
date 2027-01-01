import { expect, it } from 'vitest';

import { decodeRoomEventView } from '@shared/api/room-events/decode-room-event-view.ts';
import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import { changeRoomEvent, createRoomEvent, projectRoomEvent } from '@shared/api/room-events/room-event.ts';

const lobby = { applicationId: 'night', workspaceId: 'default', groupId: 'evening' };
const base = createRoomEvent({
    lobby,
    organizerId: 'host',
    nowEpochMs: 1,
    command: {
        action: 'create',
        closesAt: 1000,
        courts: [
            { groupId: 'board', activity: 'checkers', capacity: 2 },
            { groupId: 'cards', activity: 'hearts', capacity: 4 }
        ]
    }
});

it('counts only waiting parties for the chosen activity and clears the position on an offer', () => {
    const waiting = decodeRoomEvent({
        ...base,
        courts: base.courts.map((court) => ({
            ...court,
            seats: Array.from({ length: court.capacity }, (_, index) => ({
                principalId: court.groupId + index,
                partyId: court.groupId + index,
                offerRevision: 1,
                deadline: null
            }))
        })),
        queue: [
            { id: 'other', activity: 'hearts', players: ['remote'] },
            { id: 'pair', activity: 'checkers', players: ['earlier', 'partner'] },
            { id: 'me', activity: 'checkers', players: ['player'] }
        ]
    });
    const view = decodeRoomEventView(projectRoomEvent(waiting, 'player'));
    expect(view.queuePosition).toBe(2);
    expect(JSON.stringify(view)).not.toMatch(/earlier|partner|remote/);
    expect(projectRoomEvent(waiting, 'partner').queuePosition).toBe(1);
    expect(projectRoomEvent(waiting, 'host').queuePosition).toBeUndefined();
    expect(() => decodeRoomEventView({ ...view, queuePosition: 0 })).toThrow();
    expect(() => decodeRoomEventView({ ...view, queue: null })).toThrow();

    const advanced = changeRoomEvent({
        event: waiting,
        principalId: 'earlier',
        nowEpochMs: 2,
        command: { action: 'leave-queue' }
    });
    expect(projectRoomEvent(advanced, 'player').queuePosition).toBe(2);
    const next = changeRoomEvent({
        event: advanced,
        principalId: 'host',
        nowEpochMs: 3,
        command: { action: 'release', groupId: 'board', occurrence: 1, requeue: false }
    });
    const offered = decodeRoomEventView(projectRoomEvent(next, 'player'));
    expect(offered.offer?.groupId).toBe('board');
    expect(offered.queuePosition).toBeUndefined();
});

function receipt(activity: string, courtId: string, points: Record<string, number>) {
    const room = { ...lobby, applicationId: activity, groupId: activity };
    return {
        destination: { lobby, room, matchId: activity, courtId, occurrence: 1, activity, returnUrl: 'https://night.test/' },
        finishedAtEpochMs: 5,
        digest: 'a'.repeat(64),
        idempotencyKey: activity,
        awards: Object.entries(points).map(([principalId, points]) => ({ principalId, points }))
    };
}

it('ranks only verified award recipients across games, sharing ranks and skipping places after ties', () => {
    const event = decodeRoomEvent({
        ...base,
        receipts: [
            receipt('hearts', 'cards', { first: 3, second: 2, third: 1, fourth: 0 }),
            receipt('checkers', 'board', { second: 1, third: 0 })
        ]
    });
    const view = decodeRoomEventView(projectRoomEvent(event, 'second'));
    expect(view.eveningPoints).toBe(3);
    expect(view.eveningStanding).toEqual({ rank: 1, tied: true, participants: 4 });
    expect(JSON.stringify(view)).not.toMatch(/first|third|fourth/);
    expect(projectRoomEvent(event, 'third').eveningStanding).toEqual({ rank: 3, tied: false, participants: 4 });
    expect(projectRoomEvent(event, 'fourth').eveningStanding?.rank).toBe(4);
    const host = decodeRoomEventView(projectRoomEvent(event, 'host'));
    expect(host.eveningPoints).toBe(0);
    expect(host.eveningStanding).toBeUndefined();
    expect(projectRoomEvent(event, 'outsider').eveningStanding).toBeUndefined();
    expect(() => projectRoomEvent({ ...event, removed: ['second'] }, 'second')).toThrow();
    for (const invalid of [{ rank: 0 }, { rank: 5 }, { tied: 1 }, { principalId: 'first' }]) {
        expect(() => decodeRoomEventView({ ...view, eveningStanding: { ...view.eveningStanding, ...invalid } })).toThrow();
    }
});

it('keeps a result of fewer players than seats and refuses one of more', () => {
    const short = decodeRoomEvent({ ...base, receipts: [receipt('hearts', 'cards', { first: 1, second: 0 })] });
    expect(projectRoomEvent(short, 'first')).toMatchObject({ eveningPoints: 1, eveningStanding: { rank: 1, participants: 2 } });
    expect(projectRoomEvent(short, 'idle')).toMatchObject({ eveningPoints: 0 });
    const crowded = receipt('checkers', 'board', { first: 2, second: 1, third: 0 });
    expect(() => decodeRoomEvent({ ...base, receipts: [crowded] })).toThrow('Invalid receipt binding');
});

it('reads how many players a court still needs and refuses an impossible count', () => {
    const view = projectRoomEvent(base, 'player');
    const [board, cards] = view.courts;
    const withNeed = (playersNeeded: number) => ({
        ...view,
        courts: [{ ...board, playersNeeded }, cards]
    });
    expect(decodeRoomEventView(withNeed(1)).courts[0]?.playersNeeded).toBe(1);
    expect(decodeRoomEventView(withNeed(0)).courts[0]?.playersNeeded).toBe(0);
    for (const invalid of [withNeed(3), withNeed(-1), withNeed(0.5)]) {
        expect(() => decodeRoomEventView(invalid)).toThrow(/Invalid court availability|Players needed must be/);
    }
});
