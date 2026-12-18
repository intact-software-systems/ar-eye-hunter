import { expect, it } from 'vitest';
import { creativeSpot } from '../../../../apps/fjordfall/src/play/creative-spot.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('home');
const spot = { x: 0, z: -14 };
it('offers a crossing on the deck, shelter by water and no building on open water', () => {
    expect(creativeSpot(world, spot)?.idea).toBe('Crossing');
    expect(creativeSpot(world, { x: 7, z: -5 })?.idea).toBe('Hideout');
    expect(creativeSpot(world, { x: 7, z: -12 })).toBeUndefined();
});
it('notices a waiting parcel, never offers its occupied spot', () => {
    const paper = { ...world.sketch, grid: world.sketch.grid.map((_, i) => +(i === 42)) };
    const parcel = { ...createObject({ ...world, sketch: paper }, 'parcel', spot), cargo: 'Lift' as const };
    const village = { ...world, objects: [parcel] };
    expect(creativeSpot(village, spot)).toBeUndefined();
    expect(creativeSpot(village, { ...spot, z: -11 })?.idea).toBe('Delivery');
});
it('keeps a stage invitation on a clear deck and still respects open water', () => {
    expect(creativeSpot(world, spot, 'Stage')?.idea).toBe('Stage');
    expect(creativeSpot(world, { x: 7, z: -12 }, 'Stage')).toBeUndefined();
});
