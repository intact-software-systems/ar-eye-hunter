import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { proposePower, type MovementPower } from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { findSpot } from '../../../../apps/fjordfall/src/world/release/find-spot.ts';
import { repeatCreations } from '../../../../apps/fjordfall/src/world/repeat/repeat-creations.ts';
import { computePlacementPreview } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('home'), sketch: createTrout() };
const drawing = createObject(world, 'one', { x: 11, z: -14 });

it('repeats a floating drawing under a bird but skips the workshop cliff', () => {
    const source = { ...change(drawing, 'Float'), z: 6 };
    const bird = { ...change(drawing, 'Fly'), id: 'bird', height: 1 };
    const scene = { ...world, objects: [source, bird] };
    function stamp(x: number) {
        return repeatCreations(scene, {
            source: source.id,
            mode: 'Paint',
            points: [{ x, z: -14 }],
            spacing: 5,
            seed: 3,
            radius: 9,
            count: 5
        }, () => 'copy');
    }
    expect.soft(stamp(11).copies).toHaveLength(1);
    expect(stamp(-13).copies).toHaveLength(0);
});

function change(item: WorldObject, power: MovementPower) {
    const next = proposePower(world, item, power);
    if (typeof next === 'string') {
        throw new Error(next);
    }
    return next;
}

it.each(['Drive', 'Walk', 'Crawl', 'Fly', 'Metal'] as const)('explains how to switch from %s before seeking or dropping in water', (kind) => {
    const pending = kind === 'Metal' ? { ...drawing, material: kind } : change(drawing, kind);
    for (const exact of [true, false]) {
        expect.soft(findSpot(world, { pending, exact }, 'Water')).toMatch(/Powers.*Float.*Swim/);
    }
    expect.soft(computePlacementPreview(world, 'new', { pending }).invalid).toMatch(/Powers.*Float.*Swim/);
    expect.soft(validateWorld({ ...world, objects: [pending] })).not.toEqual([]);
    for (const power of ['Float', 'Swim'] as const) {
        const item = change(pending, power);
        expect(findSpot(world, { pending: item, exact: true }, 'Water')).toMatchObject({ x: 11, z: -14 });
        expect(computePlacementPreview(world, 'new', { pending: item }).invalid).toBe('');
    }
});

it('accepts a raised flying drawing over the channel and a hybrid boat on it', () => {
    const bird = change(drawing, 'Fly');
    const airborne = { ...bird, height: 4 };
    expect.soft(findSpot(world, { pending: bird, exact: true }, 'Air')).toEqual(airborne);
    expect.soft(validateWorld({ ...world, objects: [airborne] })).toEqual([]);
    expect.soft(computePlacementPreview(world, 'new', { pending: airborne }).invalid).toBe('');
    const boat = setAbility(change(drawing, 'Drive'), 'Float', true);
    expect(findSpot(world, { pending: boat, exact: true }, 'Water')).toMatchObject({ x: 11, z: -14 });
    expect(computePlacementPreview(world, 'new', { pending: boat }).invalid).toBe('');
});

it('opens a saved workshop-side float but prevents new placements there, including companions', () => {
    const boat = { ...change(drawing, 'Float'), x: -13 };
    expect(validateWorld({ ...world, objects: [boat] })).toEqual([]);
    expect(findSpot(world, { pending: boat, exact: true }, 'Water')).toMatch(/water/i);
    expect.soft(computePlacementPreview(world, 'new', { pending: boat }).invalid).toMatch(/water/i);
    const pending = { ...drawing, id: 'two' };
    expect(computePlacementPreview(world, 'copy', { pending, companions: [boat] }).invalid).toMatch(/water/i);
});
