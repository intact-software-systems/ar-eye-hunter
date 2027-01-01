import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { expect } from 'vitest';

import { SimulatedMoveListRoom } from './simulated-move-list-room.ts';

/** The first player opens the room and hosts it, unless a watching host is appointed before the list opens. */
export async function openRoom(names: readonly string[], watching: readonly string[] = []): Promise<SimulatedMoveListRoom> {
    const room = new SimulatedMoveListRoom([...names, ...watching], watching);
    await room.advance(7_000);
    expect(room.hostName).toBe(names[0]);
    expect(await room.answer(room.browser(names[0]).open('list-1'))).toMatchObject({ status: 'opened' });
    await room.advance(1_000);
    return room;
}

/** Ada watches and hosts; the others play. */
export async function openWatchedRoom(players: readonly string[]): Promise<SimulatedMoveListRoom> {
    const room = new SimulatedMoveListRoom([...players, 'ada'], ['ada']);
    await room.advance(7_000);
    room.changeDirector({ principalId: players[0], sessionId: players[0] }, {
        operation: 'appoint',
        expectedDirectorEpoch: 1,
        targetPrincipalId: 'ada',
        targetSessionId: 'ada'
    });
    await room.advance(7_000);
    expect(await room.answer(room.browser(players[0]).open('list-1'))).toMatchObject({ status: 'opened' });
    await room.advance(1_000);
    return room;
}

/** The players move in turn, from move `from` up to and including move `to`. */
export async function play(room: SimulatedMoveListRoom, names: readonly string[], [from, to]: readonly [number, number]): Promise<void> {
    for (let number = from; number <= to; number += 1) {
        const answer = await room.answer(room.browser(names[number % names.length]).append(number, `move ${number}`));
        expect(answer).toMatchObject({ status: 'appended', move: { number, value: `move ${number}` } });
    }
}

/** Moves so long that the list needs a frame for about every nineteen of them. */
export async function playLong(room: SimulatedMoveListRoom, names: readonly string[], [from, to]: readonly [number, number]): Promise<void> {
    for (let number = from; number <= to; number += 1) {
        const value = `${number} ${'x'.repeat(2_000)}`;
        expect(await room.answer(room.browser(names[number % names.length]).append(number, value))).toMatchObject({ status: 'appended' });
    }
}

export function valuesOf(room: SimulatedMoveListRoom, name: string): readonly ApiJsonValue[] {
    return room.browser(name).moves.map((move) => move.value);
}

export const upTo = (count: number): readonly string[] => Array.from({ length: count }, (_, index) => `move ${index + 1}`);
