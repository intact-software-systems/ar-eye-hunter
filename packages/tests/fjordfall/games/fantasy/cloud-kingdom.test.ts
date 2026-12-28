import { expect, it } from 'vitest';

import { createSketch, MAX_DEPTH } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('sky');
const drawing = createSketch();
const tiny = { ...drawing, depth: 1, grid: drawing.grid.map((_, index) => index === 0 ? 2 : 0) };
const large = { ...drawing, depth: MAX_DEPTH, grid: drawing.grid.map(() => 3) };

it.each([
    { route: 'through', size: 'one block', sketch: tiny },
    { route: 'through', size: 'full', sketch: large },
    { route: 'over', size: 'one block', sketch: tiny },
    { route: 'over', size: 'full', sketch: large }
])('flies $route the cloud arch with a $size drawing and lights the crown', async ({ route, sketch }) => {
    const source = { ...createObject(world, 'design', { x: 0, z: 0 }), sketch };
    const course = createAdventure({ world, source, power: 'Fly', adventure: 'Cloud Kingdom' });
    expect(course.left).toBeFalsy();
    const reopened = await readWorldFile(new File([JSON.stringify(course.right)], 'sky.json'));
    expect(reopened.left).toBeFalsy();

    const play = new SoloPlay(reopened.right!);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    expect(frame.game?.inventory).toEqual([]);
    const high = route === 'over';
    const legs = [
        { z: 0, y: 30 },
        { z: -10, y: high ? 39 : 30 },
        { z: -15, y: high ? 39 : 30 },
        { z: -24, y: 30 }
    ];
    for (const leg of legs) {
        for (let tick = 0; tick < 300 && !frame.game?.result; tick++) {
            const ride = frame.poses.find((pose) => pose.id === 'ride')!;
            expect(frame.occupied).toBe('ride');
            expect(frame.poses.find((pose) => pose.id === 'crown')?.lit).toBe(false);
            const lift = Math.abs(ride.y - leg.y) < .08 ? 0 : Math.sign(leg.y - ride.y);
            if (!lift && ride.z <= leg.z + .1) {
                break;
            }
            frame = play.advance(1 / 60, { ...idleInput, move: lift ? 0 : 1, lift });
        }
        if (leg.z !== -24) {
            expect(frame.game?.inventory).toEqual(['Star']);
            const ride = frame.poses.find((pose) => pose.id === 'ride')!;
            expect(Math.abs(ride.y - leg.y)).toBeLessThan(.1);
            expect(Math.abs(ride.z - leg.z)).toBeLessThan(.2);
        }
    }
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [] });
    expect(frame.poses.find((pose) => pose.id === 'crown')?.lit).toBe(true);
});
