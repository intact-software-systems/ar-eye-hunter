import { expect, it } from 'vitest';

import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { wholeCreation } from '../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

function crossing() {
    const world = createWorld('bridge');
    const source = { ...createObject(world, 'original', { x: 9, z: 0 }), sketch: starter(starterPatterns.Plane) };
    const result = createAdventure({ world, source, adventure: 'The Broken Bridge', power: 'Fly' });
    expect(result.left).toBeUndefined();
    return result.right!;
}

const act = { ...idleInput, interact: true };
it('delivers only after releasing the parcel on the far bank', () => {
    const project = crossing();
    expect(terrainCell(project.terrain!, { x: 0, y: -1, z: 1 })).toBe('Water');
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    expect(play.advance(1 / 60, idleInput).prompt).toBe('Grip Parcel');
    expect(play.advance(1 / 60, act).prompt).toBe('Deliver Parcel');
    for (let tick = 0; tick < 240; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        expect(frame.game?.result).toBe('');
        if (frame.game?.progress === 'Over the gold platform') {
            break;
        }
    }
    expect(play.advance(1 / 60, act).game?.result).toBe('solo won');
    expect(play.advance(1 / 60, idleInput).game?.result).toBe('solo won');
    expect(new SoloPlay(project).advance(0, idleInput).game?.result).toBe('');
});

it.each([
    { x: 0, z: 7, distance: -60, result: 'solo won' },
    { x: 2, z: 7, distance: -60, result: '' },
    { x: 0, z: 5, distance: -40, result: '' }
])('scores only on sand after an unattended crane moves the parcel at x=$x with reach $distance', ({ x, z, distance, result }) => {
    const project = crossing();
    const [, parcel, platform] = project.objects;
    const base = { ...createObject(project, 'crane', { x, z }), sketch: starter(['NNNN']), scale: 2 };
    const clip = transportClip({ kind: 'Gripper', axis: 'z', distance, rise: 20 });
    const part = { ...wholeCreation(base), id: 'arm', clip };
    const rule: ObjectRule = {
        id: 'lift',
        trigger: 'Cargo arrives',
        actions: [{ kind: 'Switch on', target: SELF, name: part.id }]
    };
    const crane = { ...base, parts: [part], rules: [rule] };
    const objects = [crane, { ...parcel, x, z, height: new PlayObject(crane).deck }, platform];
    const world = { ...project, objects };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    for (let i = 0; i < 240; i++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    const landing = frame.poses.find((pose) => pose.id === parcel.id)!;
    expect(landing.x).toBeCloseTo(x);
    expect(landing.z).toBeCloseTo(z + distance * .2);
    expect(frame.game?.result).toBe(result);
});

it('does not reward a parcel preplaced on the sand or attach the mission to a world missing the arch', () => {
    const project = crossing();
    const [ride, parcel, arch] = project.objects;
    const placed = new SoloPlay({ ...project, objects: [ride, { ...parcel, z: -5 }, arch] });
    expect(placed.advance(.1, idleInput).game?.result).toBe('');
    const sandbox = new SoloPlay({ ...project, objects: [ride, parcel] });
    expect(sandbox.advance(.1, idleInput).game).toBeUndefined();
});

it('lights the arch on approach without a parcel or a win', () => {
    const project = crossing();
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    const arch = project.objects[2];
    expect(play.advance(1 / 60, idleInput).poses.find((pose) => pose.id === arch.id)?.lit).toBe(false);
    for (let tick = 0; tick < 240; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        if (frame.poses.find((pose) => pose.id === 'ride')!.z < -4) {
            expect(frame.poses.find((pose) => pose.id === arch.id)?.lit).toBe(true);
            expect(frame.game?.result).toBe('');
            return;
        }
    }
    throw new Error('Did not reach the arch.');
});
