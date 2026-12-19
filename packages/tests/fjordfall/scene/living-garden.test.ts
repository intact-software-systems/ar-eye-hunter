import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { colours } from '../../../../apps/fjordfall/src/drawing/palette.ts';
import { GardenPlant } from '../../../../apps/fjordfall/src/scene/living-garden.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('garden');
const seed = createObject(world, 'sun', { x: 1, z: 2 });
const flower = { ...seed, sketch: { ...seed.sketch, overrides: { 0: 2, 1: 3, 64: 2 } } };

function artColours({ art }: GardenPlant) {
    const paint = new THREE.Color();
    return Array.from({ length: art.count }, (_, i) => {
        art.getColorAt(i, paint);
        return '#' + paint.getHexString();
    });
}

it('keeps the trout outline on the stamp and grows orange and gold petals around it', () => {
    const trout = { ...seed, sketch: createTrout() };
    const stamp = artColours(new GardenPlant(trout, 'Sprout'));
    const bloom = artColours(new GardenPlant(trout, 'Bloom'));
    expect(stamp).toContain('#12151c');
    expect(bloom.slice(0, stamp.length)).toEqual(stamp);
    const petals = bloom.slice(stamp.length);
    expect(petals).not.toContain('#12151c');
    expect(petals).toEqual(expect.arrayContaining(['#ffad3c', '#f56726']));
});

it('keeps a single-colour navy drawing navy through bloom', () => {
    const navy = { ...seed, sketch: { ...seed.sketch, overrides: { 0: 14 } } };
    const bloom = artColours(new GardenPlant(navy, 'Bloom'));
    expect(new Set(bloom)).toEqual(new Set(['#202737']));
});

it('grows a drawn flower in its own inks, with a recognisable mark at every stage', () => {
    const sizes = (['Sprout', 'Bud', 'Bloom'] as const).map((stage) => {
        const plant = new GardenPlant(flower, stage);
        const inks = artColours(plant);
        expect(inks).toEqual(expect.arrayContaining([colours[1].toLowerCase(), colours[2].toLowerCase()]));
        const size = new THREE.Box3().setFromObject(plant.root).getSize(new THREE.Vector3());
        return size.y;
    });
    expect(sizes[1]).toBeGreaterThan(sizes[0]);
    expect(sizes[2]).toBeGreaterThan(sizes[1]);
});

it('responds to showers and snow even in still mode, and returns to the original bloom', () => {
    const plant = new GardenPlant(flower, 'Bloom');
    plant.draw('Clear', 0, true);
    const height = plant.art.position.y;
    plant.draw('Rain', 2, true);
    expect(plant.art.position.y).toBeGreaterThan(height);
    plant.draw('Snow', 5, true);
    expect(plant.art.position.y).toBeLessThan(height);
    plant.draw('Clear', 10, true);
    expect(plant.art.position.y).toBe(height);
    expect(plant.art.rotation.z).toBe(0);
    plant.draw('Clear', 1, false);
    expect(plant.art.rotation.z).not.toBe(0);
});
