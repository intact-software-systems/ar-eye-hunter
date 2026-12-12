import { expect, it } from 'vitest';

import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('world');
const sketch = { ...world.sketch, depth: 1, grid: world.sketch.grid.map((_, index) => Number(index === 0)) };
const gate = { ...createObject(world, 'gate', { x: 0, z: 8 }), sketch };
const key: ObjectRule = { id: 'key', trigger: 'Interact', actions: [{ kind: 'Give item', name: 'Key', target: SELF }] };
const proximity: ObjectRule = {
    id: 'unlock',
    trigger: 'Proximity',
    radius: 3,
    condition: { kind: 'Has item', name: 'Key' },
    actions: [
        { kind: 'Open', target: SELF },
        { kind: 'Play sound', sound: 'Bell', target: SELF },
        { kind: 'Wait', seconds: 5, target: SELF },
        { kind: 'Close', target: SELF }
    ]
};
const step = 1 / 60;
const interact = { ...idleInput, interact: true };

function advance(play: SoloPlay, ticks: number, move = 0) {
    for (let tick = 0; tick < ticks; tick++) {
        play.advance(step, { ...idleInput, move });
    }
}

it('opens and rings only on entry with a key, closes on elapsed tick 300, and refuses a blocked close', () => {
    const route = { ...world, objects: [{ ...gate, rules: [key, proximity] }] };
    expect(validateWorld(route)).toEqual([]);
    const locked = new SoloPlay(route);
    expect(locked.advance(step, idleInput).sounds).toEqual([]);
    expect(locked.advance(step, interact).poses[0].y).toBe(0);
    advance(locked, 20, -1);
    advance(locked, 4, 1);
    expect(locked.advance(step, { ...idleInput, move: 1 }).sounds).toEqual(['Bell']);

    for (const blocked of [true, false]) {
        const play = new SoloPlay(route);
        const start = play.advance(step, interact);
        expect(start.sounds).toEqual(['Bell']);
        expect(start.poses[0].y).toBeGreaterThan(0);
        advance(play, 30, blocked ? 1 : 0);
        advance(play, 268);
        const before = play.advance(step, idleInput);
        expect(before.sounds).toEqual([]);
        expect(before.poses[0].y).toBeGreaterThan(0);
        const due = play.advance(step, idleInput);
        if (blocked) {
            expect(due.poses[0].y).toBeGreaterThan(0);
            expect(due.message).toContain('clear');
        }
        else {
            expect(due.poses[0].y).toBe(0);
        }
    }
});

it('orders deferred work alongside new timers by source and authored position with shared state and per-player teams', () => {
    const source: WorldObject = {
        ...gate,
        id: 'a',
        rules: [
            {
                id: 'first',
                trigger: 'Interact',
                actions: [
                    { kind: 'Join team', name: 'Blue', target: SELF },
                    { kind: 'Wait', seconds: 1, target: SELF },
                    { kind: 'Set state', name: 'Ready', target: 'b' }
                ]
            },
            { id: 'second', trigger: 'Interact', condition: { kind: 'On team', name: 'Blue' }, actions: [{ kind: 'Add count', amount: 1, target: 'b' }] }
        ]
    };
    const other: WorldObject = {
        ...gate,
        id: 'b',
        z: 6,
        rules: [
            {
                id: 'last',
                trigger: 'Timer',
                seconds: 1,
                condition: { kind: 'Count at least', amount: 1 },
                actions: [{ kind: 'Play sound', sound: 'Horn', target: SELF }]
            },
            {
                id: 'early',
                trigger: 'Timer',
                seconds: 1,
                condition: { kind: 'State is', name: 'Ready' },
                actions: [{ kind: 'Play sound', sound: 'Chime', target: SELF }]
            }
        ]
    };
    const route = { ...world, objects: [other, source] };
    const play = new SoloPlay(route);
    advance(play, 59);
    expect(play.advance(step, interact).sounds).toEqual(['Horn']);
    advance(play, 59);
    expect(play.advance(step, idleInput).sounds).toEqual(['Horn', 'Chime']);
    const reset = new SoloPlay(route);
    advance(reset, 119);
    expect(reset.advance(step, idleInput).sounds).toEqual([]);
});

it('opens a named gate idempotently on honk and ignores missing targets', () => {
    const car: WorldObject = {
        ...gate,
        id: 'car',
        rules: [
            { id: 'drive', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] },
            { id: 'honk', trigger: 'Honk input', actions: [{ kind: 'Open', target: 'gate' }] }
        ]
    };
    const play = new SoloPlay({ ...world, objects: [car, { ...gate, z: 6 }] });
    play.advance(step, interact);
    for (let attempt = 0; attempt < 2; attempt++) {
        expect(play.advance(step, { ...idleInput, honk: true }).poses.find((pose) => pose.id === 'gate')?.y).toBeGreaterThan(0);
    }
    const missing = new SoloPlay({ ...world, objects: [car] });
    missing.advance(step, interact);
    expect(missing.advance(step, { ...idleInput, honk: true }).poses[0].y).toBe(0);
});

it('rejects unbounded, recursive, incomplete and irrelevant rule fields at import', () => {
    for (
        const rule of [
            { ...proximity, radius: 0 },
            { ...proximity, trigger: 'Timer' },
            { ...proximity, condition: { kind: 'Has item' } },
            { ...proximity, actions: [{ kind: 'Wait', seconds: 0, target: SELF }] },
            { ...proximity, actions: [{ kind: 'Wait', seconds: 5, target: SELF }] },
            { ...proximity, actions: [{ kind: 'Run rule', target: SELF }] },
            { ...key, seconds: 1 }
        ]
    ) {
        expect(validateWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...gate, rules: [rule] }] })))).not.toEqual([]);
    }
});

it('does not deliver deferred rewards to a new participant using the same ID', () => {
    const source: WorldObject = {
        ...gate,
        rules: [{
            id: 'after',
            trigger: 'Interact',
            actions: [
                { kind: 'Wait', seconds: 1, target: SELF },
                { kind: 'Play sound', target: SELF, sound: 'Bell' }
            ]
        }]
    };
    const play = new SoloPlay({ ...world, objects: [source] });
    play.advance(step, interact);
    play.advanceRoom(0, new Map());
    advance(play, 59);
    expect(play.advance(step, idleInput).sounds).toEqual([]);
});

it('runs a shared timer once per room and refuses excess pending work', () => {
    const source: WorldObject = {
        ...gate,
        rules: [
            { id: 'ring', trigger: 'Timer', seconds: 1, actions: [{ kind: 'Play sound', target: SELF, sound: 'Bell' }] },
            { id: 'wait', trigger: 'Interact', actions: [{ kind: 'Wait', seconds: 3600, target: SELF }, { kind: 'Play sound', target: SELF, sound: 'Horn' }] }
        ]
    };
    const play = new SoloPlay({ ...world, objects: [source] });
    const inputs = new Map([['b', idleInput], ['a', interact]]);
    for (let tick = 0; tick < 59; tick++) {
        play.advanceRoom(step, inputs);
    }
    expect(play.advanceRoom(step, inputs).get('b')?.sounds).toEqual(['Bell']);
    for (let tick = 60; tick < 1024; tick++) {
        play.advanceRoom(step, inputs);
    }
    expect(play.advanceRoom(step, inputs).get('a')?.message).toContain('Too many waiting rules');
});

it('finishes a shared timer when the first player leaves without giving another player their key', () => {
    const source: WorldObject = {
        ...gate,
        rules: [
            {
                id: 'timer',
                trigger: 'Timer',
                seconds: 2,
                actions: [
                    { kind: 'Open', target: SELF },
                    { kind: 'Wait', seconds: 1, target: SELF },
                    { kind: 'Give item', name: 'Key', target: SELF },
                    { kind: 'Close', target: SELF }
                ]
            },
            { id: 'check', trigger: 'Interact', condition: { kind: 'Has item', name: 'Key' }, actions: [{ kind: 'Play sound', sound: 'Bell', target: SELF }] }
        ]
    };
    for (const leaves of [true, false]) {
        const play = new SoloPlay({ ...world, objects: [source] });
        const players = new Map([['b', idleInput], ['a', idleInput]]);
        for (let tick = 1; tick < 120; tick++) {
            play.advanceRoom(step, players);
        }
        expect(play.advanceRoom(step, players).get('b')?.poses[0].y).toBeGreaterThan(0);
        if (leaves) {
            players.delete('a');
        }
        else {
            players.set('0', idleInput);
        }
        for (let tick = 121; tick < 180; tick++) {
            play.advanceRoom(step, players);
        }
        expect(play.advanceRoom(step, players).get('b')?.poses[0].y).toBe(0);
        players.set(leaves ? 'b' : 'a', interact);
        expect(play.advanceRoom(step, players).get('b')?.sounds).toEqual(leaves ? [] : ['Bell']);
    }
});
