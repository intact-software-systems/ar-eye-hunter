import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import {
    idleInput,
    SoloPlay,
    type PlayInput
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
import { drivingPreset } from '../rules/driving-preset.ts';

const world = createWorld('cove');

function block(id: string, z: number, width: number): WorldObject {
    const sketch = { ...world.sketch, depth: 1, grid: world.sketch.grid.map((_, i) => Number(i < width)) };
    return { ...createObject(world, id, { x: 0, z }), name: id, sketch };
}

const fish = { ...block('Fish', 8, 1), speed: 16, rules: drivingPreset };
const gate = block('Gate', -10, 60);
const button: WorldObject = {
    ...block('Button', -7, 10),
    solid: false,
    rules: [{
        id: 'press',
        trigger: 'Touch begins',
        actions: [{ kind: 'Toggle open', target: gate.id }, { kind: 'Play sound', target: SELF, sound: 'Bell' }]
    }]
};

interface ReplayInput {
    readonly play: SoloPlay;
    readonly frames: number;
    readonly rate: number;
    readonly input: PlayInput;
}
function replay({ play, frames, rate, input }: ReplayInput) {
    let frame = play.advance(0, idleInput);
    const sounds = [];
    for (let i = 0; i < frames; i++) {
        frame = play.advance(1 / rate, input);
        sounds.push(...frame.sounds);
    }
    return { ...frame, sounds };
}

it('lets a driver exit a raised creation without flight controls', () => {
    const car = { ...fish, sketch: createTrout(), height: 1 };
    const route = { ...world, objects: [car] };
    expect(validateWorld(route)).toEqual([]);
    const play = new SoloPlay(route);
    const interact = { ...idleInput, interact: true };
    expect(play.advance(1 / 60, interact).occupied).toBe(car.id);
    replay({ play, frames: 8, rate: 60, input: { ...idleInput, lift: -1 } });
    const exit = play.advance(1 / 60, interact);
    expect(exit.occupied).toBeUndefined();
    expect(exit.poses[0].y).toBe(1);
});

it('raises a stacked gate from its own base and closes onto the supporting creation', () => {
    const lower = { ...fish, sketch: createTrout() };
    const upper = {
        ...lower,
        id: 'upper',
        height: 1.6,
        rules: [{ id: 'raise', trigger: 'Timer', seconds: 1, actions: [{ kind: 'Toggle open', target: SELF }] }] as const
    };
    const route = { ...world, objects: [lower, upper] };
    expect(validateWorld(route)).toEqual([]);
    const play = new SoloPlay(route);
    const second = { play, frames: 60, rate: 60, input: idleInput };
    const opened = replay(second);
    const closed = replay(second);
    expect([opened, closed].map((frame) => frame.poses.find((pose) => pose.id === upper.id)?.y)).toEqual([9, 1.6]);
});

it('will not raise a gate into an occupied destination', () => {
    const lower = {
        ...fish,
        sketch: createTrout(),
        rules: [{ id: 'raise', trigger: 'Timer', seconds: 1, actions: [{ kind: 'Toggle open', target: SELF }] }] as const
    };
    const upper = { ...lower, id: 'upper', height: 7.5, rules: [] };
    const route = { ...world, objects: [lower, upper] };
    expect(validateWorld(route)).toEqual([]);
    const frame = replay({ play: new SoloPlay(route), frames: 60, rate: 60, input: idleInput });
    expect(frame.poses.find((pose) => pose.id === lower.id)?.y).toBe(0);
    expect(frame.message).toMatch(/clear/);
});

it('drives through the raised gate at every render rate and leaves the authored world intact', () => {
    const route = { ...world, objects: [fish, gate, button] };
    const original = structuredClone(route);
    const arrivals = [30, 60, 144].map((rate) => {
        const play = new SoloPlay(route);
        expect(play.advance(0, idleInput).prompt).toContain('Fish');
        expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe('Fish');
        return replay({ play, frames: rate * 3, rate, input: { ...idleInput, move: 1 } });
    });
    expect(arrivals[0].camera.z).toBeLessThan(-10);
    expect(arrivals[0].sounds).toEqual(['Bell']);
    expect(arrivals[0].poses.find((pose) => pose.id === gate.id)?.y).toBeGreaterThan(0);
    expect(arrivals.slice(1)).toEqual([arrivals[0], arrivals[0]]);
    expect(route).toEqual(original);
});

it('stops a single-block driver against a single-block-thick gate at full speed', () => {
    const play = new SoloPlay({ ...world, objects: [fish, gate] });
    play.advance(1 / 60, { ...idleInput, interact: true });
    const arrival = replay({ play, frames: 180, rate: 60, input: { ...idleInput, move: 1 } });
    expect(arrival.camera.z).toBeGreaterThanOrEqual(-9.90001);
    expect(arrival.camera.z).toBeLessThan(-9.85);
    expect(arrival.speed).toBe(0);
});

it('keeps contact while pushing against a wall on a button and fires again after leaving it', () => {
    const play = new SoloPlay({ ...world, objects: [gate, { ...button, z: 8 }, block('Wall', 7.89, 10)] });
    const press = replay({ play, frames: 60, rate: 60, input: { ...idleInput, move: 1 } });
    expect(press.sounds).toEqual(['Bell']);
    expect(replay({ play, frames: 10, rate: 60, input: idleInput }).sounds).toEqual([]);
    replay({ play, frames: 20, rate: 60, input: { ...idleInput, move: -1 } });
    const again = replay({ play, frames: 30, rate: 60, input: { ...idleInput, move: 1 } });
    expect(again.sounds).toEqual(['Bell']);
    expect(again.poses.find((pose) => pose.id === 'Gate')?.y).toBe(0);
});

it('limits catch-up, keeps edges between ticks and consumes them once, with a flash cooldown', () => {
    const play = new SoloPlay({ ...world, objects: [fish] });
    expect(play.advance(1 / 120, { ...idleInput, interact: true }).occupied).toBeUndefined();
    expect(play.advance(1 / 120, idleInput).occupied).toBe(fish.id);
    const frame = play.advance(10, { ...idleInput, honk: true, lights: true, move: 1 });
    expect(frame.speed).toBeGreaterThan(0);
    expect(frame.speed).toBeLessThan(1);
    expect(frame.sounds).toEqual(['Horn']);
    expect(frame.poses[0].lit).toBe(true);
    replay({ play, frames: 20, rate: 60, input: idleInput });
    expect(play.advance(1 / 60, { ...idleInput, lights: true }).poses[0].lit).toBe(false);
    replay({ play, frames: 40, rate: 60, input: idleInput });
    expect(play.advance(1 / 60, { ...idleInput, lights: true }).poses[0].lit).toBe(true);
    const exit = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(exit.occupied).toBeUndefined();
    expect(Math.hypot(exit.camera.x, exit.camera.z - exit.poses[0].z)).toBeGreaterThan(0.37);
    expect(play.advance(1 / 60, { ...idleInput, honk: true }).sounds).toEqual([]);
});

it('applies simultaneous source triggers by ID, preserving rule and action order', () => {
    const first: WorldObject = {
        ...block('A', 8, 1),
        x: 0.1,
        solid: false,
        rules: [
            {
                id: 'secondId',
                trigger: 'Touch begins',
                actions: [{ kind: 'Play sound', target: SELF, sound: 'Horn' }, { kind: 'Play sound', target: SELF, sound: 'Chime' }]
            },
            { id: 'firstId', trigger: 'Touch begins', actions: [{ kind: 'Play sound', target: SELF, sound: 'Horn' }] }
        ]
    };
    const second = { ...button, x: -0.1, z: 8, sketch: first.sketch };
    const play = new SoloPlay({ ...world, objects: [second, gate, first] });
    expect(replay({ play, frames: 40, rate: 60, input: { ...idleInput, move: 1 } }).sounds).toEqual(['Horn', 'Chime', 'Horn', 'Bell']);
});

it('keeps an occupied gate down and an open creation undrivable', () => {
    const toggle = { kind: 'Toggle open', target: SELF } as const;
    const car: WorldObject = { ...fish, rules: [...fish.rules, { id: 'toggle', trigger: 'Honk input', actions: [toggle] }] };
    const play = new SoloPlay({ ...world, objects: [car] });
    play.advance(1 / 60, { ...idleInput, interact: true });
    expect(play.advance(1 / 60, { ...idleInput, honk: true }).poses[0].y).toBe(0);
    const opening: WorldObject = { ...fish, rules: [{ id: 'open', trigger: 'Interact', actions: [toggle, { kind: 'Drive', target: SELF }] }] };
    const refused = new SoloPlay({ ...world, objects: [opening] }).advance(1 / 60, { ...idleInput, interact: true });
    expect(refused.occupied).toBeUndefined();
    expect(refused.message).toContain('Close');
});

it('refuses closing on a pedestrian and clears transient state on restart', () => {
    const door: WorldObject = { ...block('Gate', 8, 10), rules: [{ id: 'open', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: SELF }] }] };
    const route = { ...world, objects: [door] };
    const play = new SoloPlay(route);
    const start = play.advance(0, idleInput);
    play.advance(1 / 60, { ...idleInput, interact: true });
    replay({ play, frames: 29, rate: 60, input: { ...idleInput, move: 1 } });
    const refused = play.advance(1 / 60, { ...idleInput, lookY: -1.7, interact: true });
    expect(refused.message).toContain('clear');
    expect(refused.poses[0].y).toBeGreaterThan(0);
    expect(new SoloPlay(route).advance(0, idleInput)).toEqual(start);
});

it('stays seated and explains when the four adjacent exit spots are occupied', () => {
    const objects = [fish, { ...block('left', 8, 1), x: -0.45 }, { ...block('right', 8, 1), x: 0.45 }, block('front', 7.55, 1), block('back', 8.45, 1)];
    const play = new SoloPlay({ ...world, objects });
    play.advance(1 / 60, { ...idleInput, interact: true });
    const exit = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(exit.occupied).toBe(fish.id);
    expect(exit.message).toContain('exit');
});

it('requires a nearby unoccluded interaction ahead and respects the chosen forward rotation', () => {
    const wall = block('wall', 8.5, 10);
    const tall = { ...wall, sketch: { ...wall.sketch, grid: wall.sketch.grid.map((_, i) => Number(i < 1280)) } };
    const blocked = new SoloPlay({ ...world, objects: [fish, tall] });
    expect(blocked.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBeUndefined();
    const play = new SoloPlay({ ...world, objects: [{ ...fish, forward: 1 }, { ...fish, id: 'far', name: 'Far', z: 7.5 }] });
    expect(play.advance(1 / 60, { ...idleInput, lookX: Math.PI }).prompt).toBe('');
    const enter = play.advance(1 / 60, { ...idleInput, lookX: -Math.PI, interact: true });
    expect(enter.camera.yaw).toBeCloseTo(Math.PI / 2);
    const driven = replay({ play, frames: 30, rate: 60, input: { ...idleInput, move: 1 } });
    expect(driven.camera.x).toBeLessThan(-1);
    expect(driven.camera.z).toBeCloseTo(8);
    expect(replay({ play, frames: 60, rate: 60, input: { ...idleInput, move: -1 } }).speed).toBeLessThan(0);
});

it('steers at the authored speed limit and stops off-centre travel at the shoreline', () => {
    const play = new SoloPlay({ ...world, objects: [{ ...fish, speed: 3 }] });
    play.advance(1 / 60, { ...idleInput, interact: true });
    const curve = replay({ play, frames: 30, rate: 60, input: { ...idleInput, turn: 1, move: 1 } });
    expect(curve.camera.x).toBeGreaterThan(0);
    expect(curve.camera.yaw).toBeLessThan(0);
    expect(curve.camera.yaw).toBeCloseTo(curve.poses[0].yaw);
    expect(curve.speed).toBe(3);
    const walker = new SoloPlay(world);
    replay({ play: walker, frames: 60, rate: 60, input: { ...idleInput, strafe: 1 } });
    const shore = replay({ play: walker, frames: 300, rate: 60, input: { ...idleInput, move: 1 } });
    expect(shore.camera.z).toBeGreaterThan(-6);
    expect(shore.camera.z).toBeLessThan(-5.5);
});

it('keeps the accepted rules and vehicle settings for the lifetime of one run', () => {
    const authored = { ...fish, rules: [...fish.rules] };
    const play = new SoloPlay({ ...world, objects: [authored] });
    authored.rules.length = 0;
    authored.speed = 1;
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe('Fish');
    expect(replay({ play, frames: 60, rate: 60, input: { ...idleInput, move: 1 } }).speed).toBeGreaterThan(1);
});

it('places the walker at the same point after turning through a half circle at different frame rates', () => {
    const arrivals = [30, 60, 144].map((rate) =>
        replay({ play: new SoloPlay(world), frames: rate, rate, input: { ...idleInput, move: 1, lookX: Math.PI / rate } }).camera
    );
    for (const camera of arrivals) {
        expect(camera.yaw).toBeCloseTo(-Math.PI, 10);
        expect(camera.z).toBeCloseTo(arrivals[0].z, 10);
        expect(camera.x).toBeCloseTo(arrivals[0].x, 10);
    }
});

it('does not select an object below the vertical field of view', () => {
    const tall = { ...fish, sketch: { ...fish.sketch, grid: fish.sketch.grid.map((_, i) => Number(i < 16 * 64)) } };
    const play = new SoloPlay({ ...world, objects: [tall] });
    expect(play.advance(0, idleInput).prompt).toContain('Fish');
    const sky = play.advance(1 / 60, { ...idleInput, lookY: -1.7, interact: true });
    expect(sky.occupied).toBeUndefined();
    expect(sky.prompt).toBe('');
});

it('shows a ground-level single block at the default placement and levels the view on entry', () => {
    const play = new SoloPlay({ ...world, objects: [{ ...fish, z: 7.6 }] });
    expect(play.advance(0, idleInput).prompt).toContain('Fish');
    const entered = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(entered.occupied).toBe('Fish');
    expect(entered.camera.pitch).toBe(0);
});

it('lets the player drive from the visible near end of a long rotated creation', () => {
    const row = block('Row', 5.75, 64);
    const vehicle = { ...row, sketch: { ...row.sketch, depth: 6 }, turns: 1, rules: fish.rules };
    const play = new SoloPlay({ ...world, objects: [vehicle] });
    expect(play.advance(1 / 60, { ...idleInput, lookY: 1 }).prompt).toContain('Row');
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe('Row');
});

it('can lower a raised gate once the visible part is within reach', () => {
    const gate: WorldObject = {
        ...block('LongGate', 5.75, 64),
        turns: 1,
        rules: [{ id: 'open', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: SELF }] }]
    };
    const play = new SoloPlay({ ...world, objects: [gate] });
    const opened = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(opened.poses[0].y).toBeGreaterThan(0);
    expect(opened.prompt).toBe('');
    const distant = play.advance(1 / 60, { ...idleInput, lookY: -0.5, interact: true });
    expect(distant.poses[0].y).toBeGreaterThan(0);
    const lowered = play.advance(1 / 60, { ...idleInput, lookY: -0.5, interact: true });
    expect(lowered.poses[0].y).toBe(0);
});

it('resolves racing drivers by session ID and releases the seat immediately on departure', () => {
    const play = new SoloPlay({ ...world, objects: [fish] });
    const enter = { ...idleInput, interact: true };
    const both = new Map([['zoe', enter], ['alice', enter]]);
    const start = play.advanceRoom(0, new Map([['zoe', idleInput], ['alice', idleInput]]));
    expect(start.get('zoe')?.players).toEqual([{ id: 'alice', x: 0, y: 0, z: 10, yaw: 0 }]);
    expect(start.get('alice')?.players.map((player) => player.id)).toEqual(['zoe']);
    const claimed = play.advanceRoom(1 / 60, both);
    expect(claimed.get('alice')?.occupied).toBe('Fish');
    expect(claimed.get('zoe')?.occupied).toBeUndefined();
    expect(claimed.get('zoe')?.players).toEqual([]);
    expect(claimed.get('zoe')?.prompt).toBe('');
    const shared = play.advanceRoom(1 / 15, new Map([['alice', { ...idleInput, move: 1, honk: true, lights: true }], ['zoe', idleInput]]));
    expect(shared.get('zoe')?.poses).toEqual(shared.get('alice')?.poses);
    expect(shared.get('zoe')?.poses[0].z).toBeLessThan(8);
    expect(shared.get('zoe')?.poses[0].lit).toBe(true);
    expect(shared.get('zoe')?.sounds).toEqual(['Horn']);
    const left = play.advanceRoom(0, new Map([['zoe', idleInput]]));
    expect([...left.keys()]).toEqual(['zoe']);
    expect(left.get('zoe')?.prompt).toContain('Fish');
    expect(play.advanceRoom(1 / 60, new Map([['zoe', enter]])).get('zoe')?.occupied).toBe('Fish');
    expect(play.advanceRoom(0, new Map()).size).toBe(0);
    expect(play.advanceRoom(0, both).get('zoe')?.occupied).toBeUndefined();
});

it('blocks walking through a stationary peer and shows the accepted positions to both players', () => {
    const play = new SoloPlay(world);
    const inputs = new Map([['a', { ...idleInput, strafe: 1 }], ['b', idleInput]]);
    const start = play.advanceRoom(0, inputs);
    for (let i = 0; i < 20; i++) {
        play.advanceRoom(1 / 60, inputs);
    }
    const end = play.advanceRoom(0, inputs);
    const peer = end.get('b')!;
    const walker = end.get('a')!;
    expect(peer.camera).toEqual(start.get('b')?.camera);
    expect(peer.players[0].x).toBe(walker.camera.x);
    expect(Math.hypot(walker.camera.x - peer.camera.x, walker.camera.z - peer.camera.z)).toBeGreaterThanOrEqual(.64);
    expect(walker.camera.x).toBeLessThan(peer.camera.x);
});

it('prevents a driver from reversing through another player', () => {
    const car = { ...fish, sketch: block('Wide', 8, 30).sketch };
    const play = new SoloPlay({ ...world, objects: [car] });
    play.advanceRoom(1 / 60, new Map([['a', { ...idleInput, interact: true }], ['b', idleInput]]));
    for (let i = 0; i < 90; i++) {
        play.advanceRoom(1 / 60, new Map([['a', { ...idleInput, move: -1 }], ['b', idleInput]]));
    }
    const frame = play.advanceRoom(0, new Map([['a', idleInput], ['b', idleInput]])).get('a')!;
    expect(frame.occupied).toBe(fish.id);
    expect(frame.camera.z).toBeGreaterThan(9);
    expect(frame.camera.z).toBeLessThan(10);
    expect(frame.speed).toBe(0);
});

it('runs the winning entry rule once even when it plays a sound before Drive', () => {
    const car: WorldObject = {
        ...fish,
        rules: [{ id: 'enter', trigger: 'Interact', actions: [{ kind: 'Play sound', sound: 'Bell', target: SELF }, { kind: 'Drive', target: SELF }] }]
    };
    const play = new SoloPlay({ ...world, objects: [car] });
    const enter = { ...idleInput, interact: true };
    const frames = play.advanceRoom(1 / 60, new Map([['a', enter], ['b', enter]]));
    expect(frames.get('a')?.sounds).toEqual(['Bell']);
    expect(frames.get('b')?.message).toContain('driving');
});

it('keeps gates clear of the other player and admits the same request once they leave', () => {
    const switchObject: WorldObject = {
        ...block('switch', 8, 1),
        rules: [{ id: 'toggle', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: 'door' }] }]
    };
    const door = { ...block('door', 8, 4), x: .68, solid: false };
    const play = new SoloPlay({ ...world, objects: [switchObject, door] });
    const toggle = { ...idleInput, interact: true };
    const walk = new Map([['a', idleInput], ['b', { ...idleInput, move: 1 }]]);
    for (let i = 0; i < 30; i++) {
        play.advanceRoom(1 / 60, walk);
    }
    const refused = play.advanceRoom(1 / 60, new Map([['a', toggle], ['b', idleInput]]));
    expect(refused.get('a')?.message).toContain('clear');
    expect(refused.get('b')?.poses.find((pose) => pose.id === 'door')?.y).toBe(0);
    const opened = play.advanceRoom(1 / 60, new Map([['a', toggle]]));
    expect(opened.get('a')?.poses.find((pose) => pose.id === 'door')?.y).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) {
        play.advanceRoom(1 / 60, walk);
    }
    const blocked = play.advanceRoom(1 / 60, new Map([['a', toggle], ['b', idleInput]]));
    expect(blocked.get('b')?.poses.find((pose) => pose.id === 'door')?.y).toBeGreaterThan(0);
});

it('does not seat a driver on top of a peer standing inside a non-solid creation', () => {
    const play = new SoloPlay({ ...world, objects: [{ ...fish, solid: false, sketch: block('Wide', 8, 30).sketch }] });
    const walk = new Map([['a', idleInput], ['b', { ...idleInput, move: 1 }]]);
    for (let frame = 0; frame < 30; frame++) {
        play.advanceRoom(1 / 60, walk);
    }
    const refused = play.advanceRoom(1 / 60, new Map([['a', { ...idleInput, interact: true }], ['b', idleInput]]));
    expect(refused.get('a')?.occupied).toBeUndefined();
    expect(refused.get('a')?.message).toContain('clear');
});

it('lets each of four players claim the starter trout from their spawn position', () => {
    const trout = { ...fish, z: 7.6, sketch: createTrout(), name: 'Trout' };
    const inputs = new Map(['one', 'two', 'three', 'four'].map((id) => [id, idleInput]));
    for (const id of inputs.keys()) {
        const play = new SoloPlay({ ...world, objects: [trout] });
        const frames = play.advanceRoom(0, inputs);
        expect(frames.get(id)?.prompt).toContain('Trout');
        expect(frames.get(id)?.players).toHaveLength(3);
        const claiming = new Map(inputs);
        claiming.set(id, { ...idleInput, interact: true });
        expect(play.advanceRoom(1 / 60, claiming).get(id)?.occupied).toBe(trout.id);
    }
});

it('does not offer a tall column entirely beyond the bottom-right corner of the viewport', () => {
    const column = {
        ...fish,
        x: 1.85,
        z: 9.1,
        sketch: { ...fish.sketch, depth: 6, grid: fish.sketch.grid.map((_, i) => Number(i % 64 === 0 && i < 20 * 64)) }
    };
    const play = new SoloPlay({ ...world, objects: [column] });
    const landscape = { ...idleInput, aspect: 844 / 390 };
    expect(play.advance(0, landscape).prompt).toBe('');
    expect(play.advance(1 / 60, { ...landscape, interact: true }).occupied).toBeUndefined();
});

const portrait = { ...idleInput, aspect: 390 / 844 };
function islands(left: number, z: number): WorldObject {
    const grid = fish.sketch.grid.map((_, i) => Number(i < 24 * 64 && (i % 64 === left || i % 64 === 63 - left)));
    return { ...fish, id: 'islands', name: 'Islands', z, sketch: { ...fish.sketch, depth: 6, grid } };
}

it('ignores a disconnected drawing when only the empty gap is in view', () => {
    const play = new SoloPlay({ ...world, objects: [islands(12, 7.7)] });
    expect(play.advance(0, portrait).prompt).toBe('');
    expect(play.advance(1 / 60, { ...portrait, interact: true }).occupied).toBeUndefined();
    expect(play.advance(1 / 60, { ...portrait, lookX: 0.95 }).prompt).toBe('Drive Islands');
});

it('allows interaction through a gap in a solid creation', () => {
    const play = new SoloPlay({ ...world, objects: [{ ...islands(0, 7.7), rules: [] }, { ...fish, z: 7.1 }] });
    expect(play.advance(0, portrait).prompt).toBe('Drive Fish');
    expect(play.advance(1 / 60, { ...portrait, interact: true }).occupied).toBe('Fish');
});

it('keeps a target hidden behind touching blocks of a sculpted wall', () => {
    const wall = block('Wall', 8.5, 22);
    const grid = wall.sketch.grid.map((_, i) => Number(i !== 0 && i % 64 < 22 && i < 21 * 64));
    const obstacle = { ...wall, x: 0.01, sketch: { ...wall.sketch, grid } };
    const vehicle = { ...fish, z: 7.6, sketch: { ...fish.sketch, depth: 6 } };
    const play = new SoloPlay({ ...world, objects: [obstacle, vehicle] });
    expect(play.advance(0, portrait).prompt).toBe('');
    expect(play.advance(1 / 60, { ...portrait, interact: true }).occupied).toBeUndefined();
});

it('rejects a visible creation when only its empty gap is within three metres', () => {
    const play = new SoloPlay({ ...world, objects: [islands(0, 7.7)] });
    const view = { ...portrait, lookX: 0.95 };
    expect(play.advance(1 / 60, view).prompt).toBe('');
    expect(play.advance(1 / 60, { ...portrait, interact: true }).occupied).toBeUndefined();
});

it('chooses the closest visible blocks when a wider footprint starts nearer', () => {
    const sides = islands(10, 7.75);
    const centre = { ...fish, z: 7.05, sketch: { ...fish.sketch, depth: 6 } };
    const landscape = { ...idleInput, aspect: 844 / 390 };
    const play = new SoloPlay({ ...world, objects: [sides, centre] });
    expect(play.advance(0, landscape).prompt).toBe('Drive Fish');
    expect(play.advance(1 / 60, { ...landscape, interact: true }).occupied).toBe('Fish');
});

it('includes visible surfaces exactly three metres away', () => {
    const trout = { ...fish, z: 6.6, sketch: { ...createTrout(), depth: 8 } };
    const play = new SoloPlay({ ...world, objects: [trout] });
    expect(play.advance(0, idleInput).prompt).toBe('Drive Fish');
});

it('shows the breakage hint for a late impact and clears it two seconds later', () => {
    const glass: WorldObject = { ...fish, material: 'Glass' };
    const play = new SoloPlay({ ...world, objects: [glass, gate] });
    for (let tick = 0; tick < 180; tick++) {
        play.advance(1 / 60, idleInput);
    }
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(glass.id);
    for (let tick = 0; tick < 240; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        if (!frame.occupied) {
            expect(frame.message).toContain('Glass broke');
            for (let delay = 0; delay < 120; delay++) {
                play.advance(1 / 60, idleInput);
            }
            expect(play.advance(0, idleInput).message).toBe('');
            return;
        }
    }
    throw new Error('The glass never broke.');
});

it('offers a world portal only to a nearby walker looking at the linked creation', () => {
    const play = new SoloPlay({ ...world, objects: [fish, gate] });
    const links = [{ object: fish.id, world: 'bay' }, { object: gate.id, world: 'ridge' }];
    play.advance(1 / 60, idleInput);
    expect(play.nearbyPortal(links)).toBe(fish.id);
    expect(play.nearbyPortal([links[1]])).toBeUndefined();
    play.advance(1 / 60, { ...idleInput, interact: true });
    expect(play.nearbyPortal(links)).toBeUndefined();
    play.restoreWalk({ x: 0, z: 10, yaw: Math.PI, pitch: -.25, thirdPerson: false });
    expect(play.nearbyPortal(links)).toBeUndefined();
});
