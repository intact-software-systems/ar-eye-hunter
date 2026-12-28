import { expect, it } from 'vitest';

import { Referee } from '../server/referee.ts';
import { battleship } from '../src/battleship/battleship.ts';
import { chooseTurn } from '../src/battleship/choose-turn.ts';
import { createFleet } from '../src/battleship/fleet.ts';

const rules = battleship.rules(2);
const north = [0, 10, 20, 30, 40];
const south = [90, 80, 70, 60, 50];

it('accepts five straight ships including both edge directions and rejects overlaps and wraparound', () => {
    const initial = rules.initial();
    const invalid = [[], [0, 10, 20, 30], [0, 10, 20, 30, 40, 99], [0, 10, 20, 30, 30], [6, 10, 20, 30, 40], [160, 10, 20, 30, 40], [100, 11, 12, 13, 14]];
    for (const fleet of invalid) {
        expect(rules.apply(initial, fleet).left).toBeDefined();
    }
    expect(rules.apply(initial, [105, 106, 107, 108, 189]).right?.side).toBe(1);
    expect(rules.apply(initial, 0).left).toBeDefined();
    expect([null, {}, '1', 100, -1, 0.2, Array(5), [0, 1, 2, 3, '4'], north, 99, 0].filter(battleship.isAction)).toEqual([north, 99, 0]);
});

it('publishes identical snapshots and history for different hidden fleets, including on recovery', () => {
    const room = new Referee(battleship, 2, 'host');
    room.join('host');
    room.join('guest');
    const id = room.read('host').match!.id;
    const deploy = { kind: 'turn', id, revision: 0, action: north };
    room.accept('host', deploy);
    room.join('guest');
    expect(room.read('guest').match).toEqual({
        id,
        revision: 1,
        history: ['Navy deployed'],
        position: { side: 1, settingUp: true, fleet: [], shots: [], incoming: [] }
    });
    room.accept('guest', { ...deploy, revision: 1, action: south });
    room.join('host');
    const recovered = room.read('host').match!;
    expect(recovered.position).toEqual({ side: 0, settingUp: false, fleet: north, shots: [], incoming: [] });
    expect(recovered.history).toEqual(['Navy deployed', 'Gold deployed']);
    const first = rules.apply(rules.initial(), north).right!;
    const alternative = rules.apply(first, [100, 101, 102, 103, 104]).right!;
    expect(battleship.view(alternative, 0)).toEqual(recovered.position);
});

it('alternates after hits and misses, rejects duplicate shots and ends with the fifth sink', () => {
    let position = rules.apply(rules.apply(rules.initial(), north).right!, south).right!;
    expect(rules.apply(position, north).left).toBeDefined();
    const targets = [50, 51, 60, 61, 62, 70, 71, 72, 80, 81, 82, 83, 90, 91, 92, 93, 94];
    for (const [index, target] of targets.entries()) {
        expect(position.side).toBe(0);
        position = rules.apply(position, target).right!;
        if (index === 0) {
            expect(battleship.view(position, 0).shots).toEqual([{ cell: 50, mark: 'Hit' }]);
        }
        if (index === 1) {
            expect(battleship.view(position, 0).shots.at(-1)?.mark).toBe('Sunk');
        }
        if (index < 16) {
            expect(position.side).toBe(1);
            expect(position.result).toBeUndefined();
            position = rules.apply(position, 99 - index).right!;
            expect(battleship.view(position, 1).shots.at(-1)?.mark).toBe('Miss');
            expect(rules.apply(position, target).left).toBeDefined();
        }
    }
    expect(position.result?.winner).toBe(0);
    expect(rules.apply(position, 42).left).toBeDefined();
    expect(battleship.view(position, 1)).toEqual({
        side: position.side,
        settingUp: false,
        fleet: south,
        incoming: targets.map((cell, index) => ({ cell, mark: [1, 4, 7, 11, 16].includes(index) ? 'Sunk' : 'Hit' })),
        shots: Array.from({ length: 16 }, (_, i) => ({ cell: 99 - i, mark: 'Miss' })),
        result: position.result
    });
});

it.each(['Easy', 'Medium', 'Hard'] as const)('finishes with %s workers using only seat projections', (level) => {
    let seed = 53;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let game = 0; game < 8; game++) {
        let position = rules.initial();
        for (let turn = 0; turn < 201 && !position.result; turn++) {
            const view = battleship.view(position, position.side);
            const action = chooseTurn(view, level, random)!;
            expect(battleship.isAction(action)).toBe(true);
            position = rules.apply(position, action).right!;
        }
        expect(position.result).toBeDefined();
    }
    expect(rules.apply(rules.initial(), createFleet(() => 0)).right).toBeDefined();
});
