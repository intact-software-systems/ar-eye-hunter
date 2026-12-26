import { expect, it } from 'vitest';

import { createSketch, MAX_DEPTH } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const drawing = createSketch();
const tiny = { ...drawing, depth: 1, grid: drawing.grid.map((_, index) => index === 0 ? 2 : 0) };
const large = { ...drawing, depth: MAX_DEPTH, grid: drawing.grid.map(() => 3) };

it.each([
    { path: 'mushrooms', x: 14, size: 'one block', sketch: tiny },
    { path: 'mushrooms', x: 14, size: 'full', sketch: large },
    { path: 'fireflies', x: 26, size: 'one block', sketch: tiny },
    { path: 'fireflies', x: 26, size: 'full', sketch: large }
])('follows the $path with a $size lantern to wake the Heart Tree after reopening', async ({ x, sketch }) => {
    const world = createWorld('forest');
    const source = { ...createObject(world, 'design', { x: 3, z: 5 }), sketch };
    const original = structuredClone(source);
    const adventure = createAdventure({ world, source, power: 'Drive', adventure: 'The Enchanted Forest' });
    expect(adventure.left).toBeFalsy();
    expect(source).toEqual(original);

    const reopened = await readWorldFile(new File([JSON.stringify(adventure.right)], 'forest.json'));
    expect(reopened.left).toBeFalsy();
    expect(reopened.right?.terrain?.night).toBe(true);
    expect(reopened.right?.objects.find((item) => item.id === 'ride')?.sketch).toEqual(original.sketch);

    const play = new SoloPlay(reopened.right!);
    const aspect = 390 / 844;
    play.startAtCreation('ride', aspect);
    let frame = play.advance(0, idleInput);
    const stops = [
        { x: 20, z: 0 },
        { x, z: -9 },
        { x: 20, z: -18 },
        { x: 20, z: -25 }
    ];
    for (const stop of stops) {
        expect(frame.poses.find((item) => item.id === 'heart-tree')?.lit).toBe(false);
        for (let tick = 0; tick < 360 && !frame.game?.result; tick++) {
            const ride = frame.poses.find((item) => item.id === 'ride')!;
            if (Math.abs(ride.z) < 1 || Math.abs(ride.z + 18) < 1) {
                expect(Math.hypot(frame.camera.x - ride.x, frame.camera.z - ride.z)).toBeGreaterThan(1);
            }
            if (Math.hypot(ride.x - stop.x, ride.z - stop.z) < .4) {
                break;
            }
            const turn = ride.yaw - Math.atan2(ride.x - stop.x, ride.z - stop.z);
            frame = play.advance(1 / 60, { ...idleInput, aspect, move: .8, turn: Math.sin(turn) * 12 });
        }
        if (stop.z === 0) {
            expect(frame.game?.progress).toMatch(/mushrooms left or fireflies right/i);
        }
        expect(frame.occupied).toBe('ride');
        expect(frame.poses.find((item) => item.id === 'dusk-lamp')?.lit).toBe(true);
        expect(frame.poses.find((item) => item.id === 'dawn-lamp')?.lit).toBe(stop.z <= -18);
        if (stop.z === -9) {
            const ride = frame.poses.find((item) => item.id === 'ride')!;
            expect(Math.hypot(ride.x - x, ride.z + 9)).toBeLessThan(.4);
        }
    }
    expect(frame.game?.result).toBe('solo won');
    expect(frame.poses.find((item) => item.id === 'heart-tree')?.lit).toBe(true);
});
