import { expect, it } from 'vitest';
import { abilities, setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { materials } from '../../../../apps/fjordfall/src/play/material-physics.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('bay');
const fish = { ...createObject(world, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };
const gate = { ...fish, id: 'gate', x: 7 };

function replay(item: WorldObject, hz: number) {
    const play = new SoloPlay({ ...world, objects: [item, gate] });
    const sounds: string[] = [];
    const frames = [];
    for (let frame = 0; frame < hz * 2; frame++) {
        const result = play.advance(1 / hz, {
            ...idleInput,
            interact: frame === 0,
            move: frame >= hz / 2 ? 1 : 0,
            lift: frame >= hz / 2 ? 1 : 0
        });
        sounds.push(...result.sounds);
        if ((frame + 1) % (hz / 2) === 0) {
            frames.push(play.advance(0, idleInput));
        }
    }
    return { sounds, frames };
}

for (const name of abilities) {
    it('replays ' + name + ' at 30, 60 and 144 Hz', () => {
        const item = setAbility(fish, name, true);
        const configured = { ...item, abilities: { ...item.abilities!, destination: gate.id, route: [{ x: 4, z: 7.6 }] } };
        const expected = replay(configured, 60);
        expect(expected).not.toEqual(replay(fish, 60));
        expect(replay(configured, 30)).toEqual(expected);
        expect(replay(configured, 144)).toEqual(expected);
    });
}

for (const material of Object.keys(materials) as (keyof typeof materials)[]) {
    it('replays ' + material + ' and custom physics at 30, 60 and 144 Hz', () => {
        const car = setAbility({ ...fish, material }, 'Drive', true);
        const custom = { ...car, physics: { weight: 1.7, grip: 0.6, gravity: 5, restitution: 0.4 } };
        const standard = replay(car, 60);
        const overridden = replay(custom, 60);
        expect(standard.frames[1].speed).toBeGreaterThan(0);
        expect(standard.frames[1].speed).not.toEqual(overridden.frames[1].speed);
        for (const hz of [30, 144]) {
            expect(replay(car, hz)).toEqual(standard);
            expect(replay(custom, hz)).toEqual(overridden);
        }
    });
}
