import { expect, it } from 'vitest';

import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import {
    changeRoomEvent,
    createRoomEvent,
    projectRoomEvent,
    type RoomEvent
} from '@shared/api/room-events/room-event.ts';

function matched(capacities = [2, 2]): RoomEvent {
    const event = createRoomEvent({
        guestHosted: true,
        lobby: { applicationId: 'app', workspaceId: 'w', groupId: 'lobby' },
        organizerId: 'A1',
        command: {
            action: 'create',
            courts: capacities.map((capacity, index) => ({ groupId: 'court-' + index, capacity })),
            closesAt: 500,
            claimWindowMs: 20
        },
        nowEpochMs: 1
    });
    return decodeRoomEvent({
        ...event,
        opposingInvitationId: 'c'.repeat(64),
        guestClaims: ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'].map((principalId, index) => ({
            principalId,
            claim: String(index).repeat(64),
            matchSide: index < 3 ? 'a' : 'b'
        }))
    });
}

function queue(event: RoomEvent, principalId: string, nowEpochMs = 2) {
    return changeRoomEvent({
        event,
        principalId,
        nowEpochMs,
        command: { action: 'propose', partyId: principalId, players: [principalId] }
    });
}

function seated(event: RoomEvent) {
    return event.courts.map((court) => court.seats.map((seat) => seat.principalId));
}

it('pairs A1 with B1 and A2 with B2 after A2 moves their offer to another device', () => {
    let event = queue(queue(matched(), 'A1'), 'A2');
    expect(seated(event)).toEqual([['A1'], ['A2']]);
    const transferDigest = 'd'.repeat(64);
    event = changeRoomEvent({ event, principalId: 'A2', nowEpochMs: 3, command: { action: 'issue-transfer', transferDigest, windowMs: 50 } });
    event = changeRoomEvent({ event, principalId: 'phone', nowEpochMs: 4, command: { action: 'redeem-transfer', transferDigest } });
    event = queue(queue(decodeRoomEvent(event), 'B1', 5), 'B2', 5);
    expect(seated(event)).toEqual([['A1', 'B1'], ['phone', 'B2']]);
});

it('fills the oldest opposing vacancy before an empty court or a newer reservation on an earlier court', () => {
    let event = queue(queue(matched(), 'A1'), 'A2', 10);
    event = changeRoomEvent({ event, principalId: 'worker', nowEpochMs: 22, command: { action: 'settle' } });
    expect(projectRoomEvent(event, 'A1').lastExpiredOffer?.deadline).toBe(22);
    expect(seated(queue(event, 'B1', 22))).toEqual([[], ['A2', 'B1']]);
    event = queue(event, 'A3', 22);
    expect(seated(queue(event, 'B1', 22))).toEqual([['A3'], ['A2', 'B1']]);
});

it('skips same-side waiters without consuming them and requeues claimed players behind their side', () => {
    let event = matched([2]);
    for (const player of ['A1', 'A2', 'A3', 'B1', 'B2']) {
        event = queue(event, player);
    }
    expect(seated(event)).toEqual([['A1', 'B1']]);
    for (const principalId of ['A1', 'B1']) {
        const offer = projectRoomEvent(event, principalId).offer!;
        event = changeRoomEvent({ event, principalId, nowEpochMs: 3, command: { ...offer, action: 'claim' } });
    }
    event = changeRoomEvent({ event, principalId: 'A1', nowEpochMs: 4, command: { action: 'release', groupId: 'court-0', occurrence: 1, requeue: true } });
    expect(seated(event)).toEqual([['A2', 'B2']]);
    expect(event.queue.map((party) => party.players)).toEqual([['A3'], ['A1'], ['B1']]);
});

it('keeps a computer place playable by one guest without displacing a human opponent', () => {
    const event = queue(queue(queue(matched([2, 1]), 'A1'), 'A2'), 'B1');
    expect(seated(event)).toEqual([['A1', 'B1'], ['A2']]);
});

it('requires an individual invitation claim for each opposing queue request', () => {
    const event = matched();
    expect(() => queue(event, 'unknown')).toThrow();
    for (const players of [['A1', 'A2'], ['A1', 'B1']]) {
        expect(() => changeRoomEvent({ event, principalId: 'A1', nowEpochMs: 2, command: { action: 'propose', partyId: 'duo', players } })).toThrow();
    }
});

it('rejects a stored opposing allocation with a missing claim or two players from one side', () => {
    const event = queue(queue(matched([2]), 'A1'), 'B1');
    const court = event.courts[0];
    for (const principalId of ['A2', 'unknown']) {
        const seats = [court.seats[0], { ...court.seats[1], principalId }];
        expect(() => decodeRoomEvent({ ...event, courts: [{ ...court, seats }] })).toThrow();
    }
    expect(() => decodeRoomEvent({ ...event, queue: [{ id: 'missing', players: ['unknown'] }] })).toThrow();
});

it('limits court size only in opposing play', () => {
    const event = matched();
    const courts = [{ ...event.courts[0], capacity: 3 }];
    expect(() => decodeRoomEvent({ ...event, courts })).toThrow();
    const { opposingInvitationId, guestClaims, ...ordinary } = event;
    expect(decodeRoomEvent({ ...ordinary, courts }).courts).toEqual(courts);
});
