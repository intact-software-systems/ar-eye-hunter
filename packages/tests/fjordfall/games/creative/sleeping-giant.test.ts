import { expect, it } from 'vitest';

import { starter, starterPatterns } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { song } from '../../../../../apps/fjordfall/src/rules/tunes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

function course() {
    const world = createWorld('giant');
    const source = { ...createObject(world, 'drawing', { x: 0, z: 3 }), sketch: starter(starterPatterns.Plane) };
    const result = createAdventure({ world, source, adventure: 'The Sleeping Giant', power: 'Drive' });
    expect(result.left).toBeUndefined();
    return result.right!;
}

const honk = { ...idleInput, honk: true };
const drive = { ...idleInput, move: 1 };

it('plays the tune anywhere but wakes the giant only within earshot', () => {
    const world = course();
    expect(world.game).toBeUndefined();
    const play = new SoloPlay(world);
    play.startAtCreation('ride');
    const distant = play.advance(1 / 60, honk);
    expect(distant.sounds).toContain(song(['C', 'E', 'G']));
    expect(distant.game?.result).toBe('');
    for (let tick = 0; tick < 100; tick++) {
        expect(play.advance(1 / 60, drive).game?.result).toBe('');
    }
    expect(play.advance(1 / 60, honk).game?.result).toBe('solo won');
    const awake = play.advance(.1, idleInput);
    expect(awake.poses.find((pose) => pose.id === 'sleeping-giant')?.lit).toBe(true);
});

it('can nudge the giant awake without honking', () => {
    const play = new SoloPlay(course());
    play.startAtCreation('ride');
    for (let tick = 0; tick < 160; tick++) {
        play.advance(1 / 60, drive);
    }
    expect(play.advance(1 / 60, idleInput).game?.result).toBe('solo won');
});

it('accepts a lights signal only when connected to the giant', () => {
    const world = course();
    const [ride, ...rest] = world.objects;
    const wired = {
        ...ride,
        rules: [{
            id: 'signal',
            trigger: 'Lights input' as const,
            actions: [{ kind: 'Flash lights' as const, target: 'sleeping-giant' }]
        }]
    };
    for (const vehicle of [ride, wired]) {
        const play = new SoloPlay({ ...world, objects: [vehicle, ...rest] });
        play.startAtCreation('ride');
        const signal = play.advance(1 / 60, { ...idleInput, lights: true });
        expect(signal.game?.result).toBe(vehicle === ride ? '' : 'solo won');
    }
});

it('lets a walker wake the giant by ringing the gold bell instead', () => {
    const play = new SoloPlay(course());
    play.startAtCreation('dawn-bell');
    for (let tick = 0; tick < 40; tick++) {
        play.advance(1 / 60, drive);
    }
    const ring = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(ring.sounds).toContain('Bell');
    expect(ring.game?.result).toBe('solo won');
});

it('does not count an object already touching the giant when Play starts', () => {
    const world = course();
    const [ride, giant, bell] = world.objects;
    const play = new SoloPlay({ ...world, objects: [ride, giant, { ...bell, x: giant.x, z: giant.z + .585 }] });
    const start = play.advance(.1, idleInput);
    expect(start.sounds).toContain('Chime');
    expect(start.game?.result).toBe('');
});
