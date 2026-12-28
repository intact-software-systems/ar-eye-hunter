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
    { route: 'pines', x: -5, size: 'one block', sketch: tiny },
    { route: 'pines', x: -5, size: 'full grid', sketch: large },
    { route: 'wheels', x: 5, size: 'one block', sketch: tiny },
    { route: 'wheels', x: 5, size: 'full grid', sketch: large }
])('drives by the $route with a $size machine to make and install a motor after reopening', async ({ x, sketch }) => {
    const world = { ...createWorld('valley'), sketch };
    const source = createObject(world, 'design', { x: 4, z: 3 });
    const original = structuredClone(source);
    const adventure = createAdventure({ world, source, power: 'Drive', adventure: 'The Forgotten Valley' });
    expect(adventure.left).toBeFalsy();
    expect(source).toEqual(original);

    const reopened = await readWorldFile(new File([JSON.stringify(adventure.right)], 'valley.json'));
    expect(reopened.left).toBeFalsy();
    expect(reopened.right!.objects.find((item) => item.id === 'ride')?.sketch).toEqual(original.sketch);

    const play = new SoloPlay(reopened.right!);
    const aspect = 390 / 844;
    play.startAtCreation('ride', aspect);
    let frame = play.advance(0, idleInput);
    expect(frame.game?.inventory).toEqual([]);
    const stops = [
        { x: 0, z: 2, inventory: ['Gear'] },
        { x: 0, z: -4, inventory: ['Gear', 'Coil'] },
        { x, z: -13, inventory: ['Gear', 'Coil'] },
        { x: 0, z: -22, inventory: ['Motor'] },
        { x: 0, z: -30, inventory: [] }
    ];
    for (const target of stops) {
        for (let tick = 0; tick < 360 && !frame.game?.result; tick++) {
            const pose = frame.poses.find((item) => item.id === 'ride')!;
            if (Math.abs(pose.z + 22) < 1) {
                expect(Math.hypot(frame.camera.x - pose.x, frame.camera.z - pose.z)).toBeGreaterThan(1);
            }
            if (Math.hypot(pose.x - target.x, pose.z - target.z) < .35) {
                break;
            }
            const turn = pose.yaw - Math.atan2(pose.x - target.x, pose.z - target.z);
            frame = play.advance(1 / 60, { ...idleInput, aspect, move: .6, turn: Math.sin(turn) * 12 });
        }
        if (target.z === -4) {
            expect(frame.game?.progress).toMatch(/pines left or mills right/i);
        }
        expect(frame.occupied).toBe('ride');
        expect(frame.game?.inventory).toEqual(target.inventory);
        expect(frame.poses.find((item) => item.id === 'workshop')?.lit).toBe(target.z === -30);
        if (target.x !== 0) {
            const pose = frame.poses.find((item) => item.id === 'ride')!;
            expect(Math.hypot(pose.x - target.x, pose.z - target.z)).toBeLessThan(.35);
        }
    }
    expect(frame.game?.result).toBe('solo won');
});
