import { expect, it } from 'vitest';

import { activeGait } from '../../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { createSketch, MAX_DEPTH } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const drawing = createSketch();
const tiny = { ...drawing, depth: 1, grid: drawing.grid.map((_, index) => index === 0 ? 2 : 0) };
const large = { ...drawing, depth: MAX_DEPTH, grid: drawing.grid.map(() => 3) };

it.each(
    [
        { route: 'fire flowers', x: -5, power: 'Walk', sketch: tiny },
        { route: 'fire flowers', x: -5, power: 'Crawl', sketch: large },
        { route: 'ice spires', x: 5, power: 'Walk', sketch: large },
        { route: 'ice spires', x: 5, power: 'Crawl', sketch: tiny }
    ] as const
)('$power past the $route and warm the dragon after reopening', async ({ x, power, sketch }) => {
    const world = { ...createWorld('volcano'), sketch };
    const source = createObject(world, 'design', { x: 4, z: 3 });
    const original = structuredClone(source);
    const adventure = createAdventure({ world, source, power, adventure: 'Dragon Island' });
    expect(adventure.left).toBeFalsy();
    expect(source).toEqual(original);

    const reopened = await readWorldFile(new File([JSON.stringify(adventure.right)], 'island.json'));
    expect(reopened.left).toBeFalsy();
    const ride = reopened.right!.objects.find((item) => item.id === 'ride')!;
    expect(activeGait(ride)).toBe(power);
    expect(ride.sketch).toEqual(original.sketch);

    const play = new SoloPlay(reopened.right!);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    expect(frame.game?.inventory).toEqual([]);
    for (const target of [{ x: 0, z: 0 }, { x, z: -9 }, { x: 0, z: -19 }]) {
        for (let tick = 0; tick < 520 && !frame.game?.result; tick++) {
            const pose = frame.poses.find((item) => item.id === 'ride')!;
            if (Math.hypot(pose.x - target.x, pose.z - target.z) < .4) {
                break;
            }
            const turn = pose.yaw - Math.atan2(pose.x - target.x, pose.z - target.z);
            frame = play.advance(1 / 60, { ...idleInput, move: .8, turn: Math.sin(turn) * 12 });
        }
        expect(frame.occupied).toBe('ride');
        if (target.z !== -19) {
            const pose = frame.poses.find((item) => item.id === 'ride')!;
            expect(Math.hypot(pose.x - target.x, pose.z - target.z)).toBeLessThan(.4);
            expect(frame.game?.inventory).toEqual(['Ember']);
            expect(frame.poses.find((item) => item.id === 'dragon')?.lit).toBe(false);
        }
    }
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [] });
    expect(frame.poses.find((item) => item.id === 'dragon')?.lit).toBe(true);
});
