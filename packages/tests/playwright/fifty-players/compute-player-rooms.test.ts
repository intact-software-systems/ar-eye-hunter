import { describe, expect, it } from 'vitest';

import {
    computeMachineRooms,
    computePlayerRooms,
    type PlayerRoom
} from '../../../../tests/playwright/fifty-players/compute-player-rooms.ts';

function countPlayers(rooms: readonly PlayerRoom[]): number {
    return rooms.reduce((sum, { players }) => sum + players, 0);
}

function describeRooms(rooms: readonly PlayerRoom[]): Record<string, number[]> {
    const sizes: Record<string, number[]> = {};
    for (const { game, players } of rooms) {
        (sizes[game] ??= []).push(players);
    }
    return sizes;
}

describe('computePlayerRooms', () => {
    it('seats 50 players in whole rooms of the four games', () => {
        expect(describeRooms(computePlayerRooms(50))).toEqual({
            'rallar-table': [2, 2, 2, 2, 2, 2, 2],
            'grumpy-town': [4, 4, 4],
            dropworks: [4, 4, 4],
            fjordfall: [4, 4, 4]
        });
    });

    it('plays all four games with 8 players', () => {
        expect(describeRooms(computePlayerRooms(8))).toEqual({
            'rallar-table': [2],
            'grumpy-town': [2],
            dropworks: [2],
            fjordfall: [2]
        });
    });

    it('seats exactly the players asked for, each room with a name of its own', () => {
        for (let players = 2; players <= 64; players += 2) {
            const rooms = computePlayerRooms(players);
            expect(countPlayers(rooms)).toBe(players);
            expect(new Set(rooms.map(({ roomId }) => roomId)).size).toBe(rooms.length);
        }
    });

    it.each([0, 1, 7, -2, 2.5, Number.NaN])('refuses %s players', (players) => {
        expect(() => computePlayerRooms(players)).toThrow('even');
    });
});

describe('computeMachineRooms', () => {
    it('gives every room to exactly one machine and no machine many more players than another', () => {
        const rooms = computePlayerRooms(50);
        for (let machineCount = 1; machineCount <= rooms.length; machineCount++) {
            const machines = Array.from(
                { length: machineCount },
                (_, index) => computeMachineRooms(rooms, { machine: index + 1, machineCount })
            );
            expect(machines.flat().toSorted((left, right) => left.roomId.localeCompare(right.roomId)))
                .toEqual(rooms.toSorted((left, right) => left.roomId.localeCompare(right.roomId)));
            const players = machines.map(countPlayers);
            expect(Math.max(...players) - Math.min(...players)).toBeLessThanOrEqual(4);
        }
    });

    it('refuses a machine outside the count, and more machines than rooms', () => {
        const rooms = computePlayerRooms(8);
        expect(() => computeMachineRooms(rooms, { machine: 3, machineCount: 2 })).toThrow('no machine 3 of 2');
        expect(() => computeMachineRooms(rooms, { machine: 0, machineCount: 2 })).toThrow('no machine 0 of 2');
        expect(() => computeMachineRooms(rooms, { machine: 1, machineCount: 5 })).toThrow('4 rooms');
    });
});
