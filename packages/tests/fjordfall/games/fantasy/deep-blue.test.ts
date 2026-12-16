import { expect, it } from 'vitest';

import { createSketch } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { adventureFor, createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('dive');
const sketch = createSketch();
const tiny = { ...sketch, depth: 1, grid: sketch.grid.map((_, i) => i === 0 ? 2 : 0) };
const large = { ...sketch, grid: sketch.grid.map(() => 3) };

it.each([
    { lane: 'kelp', x: 15, size: 'tiny', sketch: tiny },
    { lane: 'kelp', x: 15, size: 'large', sketch: large },
    { lane: 'coral', x: 25, size: 'tiny', sketch: tiny },
    { lane: 'coral', x: 25, size: 'large', sketch: large }
])('lights the drowned bell by steering down the $lane route with a $size sketch', async ({ x, sketch }) => {
    const source = { ...createObject(world, 'design', { x: 0, z: 0 }), sketch };
    const adventure = createAdventure({ world, source, power: 'Drive', adventure: 'The Deep Blue' });
    expect(adventure.left).toBeFalsy();
    const reopened = await readWorldFile(new File([JSON.stringify(adventure.right)], 'dive.json'));
    expect(reopened.left).toBeFalsy();
    const play = new SoloPlay(reopened.right!);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    expect(frame.game?.inventory).toEqual([]);
    const waypoints = [{ x: 20, z: 0 }, { x, z: -9 }, { x: 20, z: -19 }];
    for (const target of waypoints) {
        for (let tick = 0; tick < 360 && !frame.game?.result; tick++) {
            const ride = frame.poses.find((pose) => pose.id === 'ride')!;
            expect(frame.occupied).toBe('ride');
            expect(ride.y).toBeLessThan(-4);
            expect(frame.camera.y).toBeLessThan(0);
            expect(frame.poses.find((pose) => pose.id === 'bell')?.lit).toBe(false);
            if (Math.hypot(ride.x - target.x, ride.z - target.z) < .45) {
                break;
            }
            const turn = ride.yaw - Math.atan2(ride.x - target.x, ride.z - target.z);
            frame = play.advance(1 / 60, { ...idleInput, move: .8, turn: Math.sin(turn) * 12 });
        }
        if (target.z !== -19) {
            expect(frame.game?.inventory).toEqual(['Pearl']);
            expect(frame.game?.progress).toMatch(/kelp left or coral right/i);
            const ride = frame.poses.find((pose) => pose.id === 'ride')!;
            expect(Math.hypot(ride.x - target.x, ride.z - target.z)).toBeLessThan(.45);
        }
    }
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [] });
    expect(frame.poses.find((pose) => pose.id === 'bell')?.lit).toBe(true);
});

it('keeps the sub and kelp submerged after adding a reef hazard in the editor', async () => {
    const source = { ...createObject(world, 'sub', { x: 0, z: 0 }), sketch: tiny };
    const course = createAdventure({ world, source, adventure: 'The Deep Blue', power: 'Drive' }).right!;
    const game = course.game!;
    const hazard = { kind: 'Hazard', object: 'crag', points: 0, item: '' };
    const edited = { ...course, game: { ...game, objectives: [...game.objectives, hazard] } };
    const reopened = await readWorldFile(new File([JSON.stringify(edited)], 'reef.json'));
    expect(reopened.left).toBeFalsy();
    const play = new SoloPlay(reopened.right!);
    play.startAtCreation('ride');
    const frame = play.advance(1 / 60, idleInput);
    expect(frame.poses.find((pose) => pose.id === 'ride')?.y).toBeLessThan(-4);
    expect(frame.poses.find((pose) => pose.id === 'kelp-0')?.y).toBeLessThan(-4);
    expect(adventureFor(reopened.right!)).toBe('The Deep Blue');
    for (const length of [0, 1]) {
        expect(adventureFor({ ...course, game: { ...game, objectives: game.objectives.slice(0, length) } })).toBeUndefined();
    }
});
