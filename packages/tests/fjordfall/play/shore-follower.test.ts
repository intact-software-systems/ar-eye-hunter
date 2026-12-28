import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { fallenBranch } from '../../../../apps/fjordfall/src/play/physics/fallen-branch.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';

it.each([10, 20])('a %i-cell Ground friend rounds the fork without lifting or crossing it', (width) => {
    const world = { ...createWorld('bay'), terrain: starterTerrain('Archipelago') };
    const grid = world.sketch.grid.map((_, i) => i % 64 < width && i < 6 * 64 ? 3 : 0);
    const home = { ...createObject(world, 'boot', { x: 0, z: 7 }), sketch: { ...createTrout(), grid } };
    const play = new SoloPlay(world);
    play.exploreShore();
    const visitor = play.setCompanion({ home, here: false, travelling: true, movement: 'Ground' })!;
    const shape = computeFootprint(visitor);
    function walk(move: number, strafe: number, steps: number) {
        for (let i = 0; i < steps; i++) {
            const frame = play.advance(1 / 60, { ...idleInput, move, strafe });
            const { x, z } = frame.poses[0];
            expect(overlaps({ ...shape, x, z }, fallenBranch)).toBe(false);
            expect(frame.branchLift).toBe(0);
        }
    }
    walk(-1, 0, 100);
    walk(0, -1, 38);
    walk(-1, 0, 19);
    walk(0, 0, 100);
    const friend = play.advance(0, idleInput).poses[0];
    expect(friend.z).toBeGreaterThan(14);
    expect(play.shoreFriend).toBe(home);
    walk(-1, 0, 41);
    walk(0, 0, 100);
    expect(play.advance(0, idleInput).poses[0].z).toBeGreaterThan(16);
});
