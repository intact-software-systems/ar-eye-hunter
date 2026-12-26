import { expect, it } from 'vitest';

import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createMovingClearanceCheck } from '../../../../apps/fjordfall/src/scene/editing/moving-clearance.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';

const world = createWorld('shop');
const movingClearance = createMovingClearanceCheck(world.terrain);
const blocks = Array.from({ length: 12 }, (_, i) => i);
const bar = {
    ...createObject(world, 'bar', { x: 3, z: 2 }),
    sketch: { ...world.sketch, depth: 1, grid: world.sketch.grid.map((_, i) => Number(i < 12)) }
};
const blade = {
    ...createPart({ id: 'blade', name: 'Blade', light: bar.light, blocks }),
    pivot: 0,
    clip: createClip('Spin', 'y', 0)
};
const fan = { ...bar, parts: [blade] };
const wall = { ...bar, id: 'wall', name: 'Wall', z: 3 };

it('warns about a switch-driven sweep across a neighbour missed at rest and both ends of Spin', () => {
    expect(overlaps(computeFootprint(fan), computeFootprint(wall))).toBe(false);
    const room = movingClearance(fan, [fan, wall]);
    expect(room?.obstacle).toBe('Wall');
    expect(room?.depth).toBeGreaterThan(2);
    expect(movingClearance(fan, [fan, { ...wall, height: 2 }])?.obstacle).toBeUndefined();
    expect(movingClearance({ ...fan, x: 8 }, [wall])?.obstacle).toBeUndefined();
    expect(fan.parts[0].pivot).toBe(0);
});

it('turns and resizes the swept area and skips hidden or unanimated art', () => {
    const envelope = movingClearance(fan, [])!;
    const smaller = movingClearance({ ...fan, turns: 1, scale: .5 }, [])!;
    expect(smaller.width).toBeCloseTo(envelope.depth / 2);
    expect(smaller.depth).toBeCloseTo(envelope.width / 2);
    expect(movingClearance({ ...fan, parts: [{ ...blade, hidden: true }] }, [])).toBeUndefined();
    expect(movingClearance(bar, [])).toBeUndefined();
});

it('compares two sweeps even if neither reaches the resting position of the other', () => {
    const other = { ...fan, id: 'twin', name: 'Twin', z: 4 };
    expect(movingClearance(fan, [other])?.obstacle).toBe('Twin');
    expect(movingClearance(fan, [{ ...other, parts: [] }])?.obstacle).toBeUndefined();
});
