import * as THREE from 'three';
import { expect, it } from 'vitest';

import { ContactShadows } from '../../../../../apps/fjordfall/src/scene/landscape/contact-shadows.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it('grounds a moving drawing on the edited bank, clipping its shadow at water and drops', () => {
    const land = createTerrain('Blank world', 256, 2);
    const bank = { ...land, edits: { '0,-1,0': 'Air', '-1,-1,0': 'Water' } as const };
    const contacts = new ContactShadows();
    const root = new THREE.Group();
    const feet = root.position;
    const camera = new THREE.Vector3();
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    function shaded(x: number, z: number) {
        ray.ray.origin.set(x, 2, z);
        return ray.intersectObject(contacts)[0]?.point.y;
    }
    const world = createWorld('bank');
    const item = createObject({ ...world, sketch: { ...world.sketch, grid: Array(64 * 64).fill(1) } }, 'cat', { x: 0, z: 0 });
    contacts.draw(bank, [{ item, root }], camera);
    expect(shaded(.1, -.1)).toBeCloseTo(0, 1);
    expect(shaded(.1, .1)).toBeUndefined();
    expect(shaded(-.1, .1)).toBeUndefined();
    contacts.draw(land, [{ item, root }], camera);
    expect(shaded(.1, .1)).toBeCloseTo(0, 1);
    feet.set(6, 0, 0);
    contacts.draw(land, [{ item, root }], camera);
    expect(shaded(.1, .1)).toBeUndefined();
    expect(shaded(6.1, .1)).toBeCloseTo(0, 1);
    feet.y = 2;
    contacts.draw(land, [{ item, root }], camera);
    expect(contacts.visible).toBe(false);
});
