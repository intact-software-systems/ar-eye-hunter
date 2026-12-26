import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createClip } from '../../../../../apps/fjordfall/src/parts/animation/animation.ts';
import type { ObjectPart } from '../../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { ContactShadows } from '../../../../../apps/fjordfall/src/scene/landscape/contact-shadows.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('contacts');
const block = {
    ...createObject(world, 'block', { x: 0, z: 0 }),
    sketch: { ...world.sketch, depth: 1, overrides: { 0: 1 } }
};
const part: ObjectPart = {
    id: 'body',
    name: 'Body',
    blocks: [0],
    pivot: 0,
    locked: false,
    hidden: false,
    axis: 'y',
    travel: 10,
    light: '#123456',
    ability: 'Manual'
};
const ground = createTerrain('Blank world', 256, 2);
const camera = new THREE.Vector3();

function shadowHeight(contacts: ContactShadows, x: number, z: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 2, z), new THREE.Vector3(0, -1, 0));
    return ray.intersectObject(contacts)[0]?.point.y;
}

it('grounds a moving drawing on the edited bank, clipping its shadow at water and drops', () => {
    const bank = { ...ground, edits: { '0,-1,0': 'Air', '-1,-1,0': 'Water' } as const };
    const contacts = new ContactShadows();
    const drawing = new CreationMesh(block, new THREE.MeshLambertMaterial());
    const feet = drawing.root.position;
    contacts.draw(bank, [drawing], camera);
    expect(shadowHeight(contacts, .1, -.1)).toBeCloseTo(0, 1);
    expect(shadowHeight(contacts, .1, .1)).toBeUndefined();
    expect(shadowHeight(contacts, -.1, .1)).toBeUndefined();
    contacts.draw(ground, [drawing], camera);
    expect(shadowHeight(contacts, .1, .1)).toBeCloseTo(0, 1);
    feet.set(6, 0, 0);
    contacts.draw(ground, [drawing], camera);
    expect(shadowHeight(contacts, .1, .1)).toBeUndefined();
    expect(shadowHeight(contacts, 6.1, .1)).toBeCloseTo(0, 1);
    feet.y = 2;
    contacts.draw(ground, [drawing], camera);
    expect(contacts.visible).toBe(false);
    drawing.dispose();
});

it('removes the contact when the last visible part is hidden and restores it when shown', () => {
    const contacts = new ContactShadows();
    for (const hidden of [false, true, false]) {
        const drawing = new CreationMesh({ ...block, parts: [{ ...part, hidden }] }, new THREE.MeshLambertMaterial());
        contacts.draw(ground, [drawing], camera);
        expect(shadowHeight(contacts, .05, .05) !== undefined).toBe(!hidden);
        drawing.dispose();
    }
});

it('omits an entire shadow when the remaining tiles would cut through its centre', () => {
    const contacts = new ContactShadows();
    function drawing(x: number, z: number, width: number) {
        const sketch = { ...block.sketch, overrides: { 0: 1, [width - 1]: 1 } };
        const mesh = new CreationMesh({ ...block, sketch }, new THREE.MeshLambertMaterial());
        mesh.root.position.set(x, 0, z);
        return mesh;
    }
    const row = Array.from({ length: 15 }, (_, i) => drawing((i % 5) * 4, Math.floor(i / 5) * 4, 10));
    const partial = drawing(-4, 0, 10);
    const small = drawing(-8.5, .5, 5);
    contacts.draw(ground, [...row, partial], camera);
    expect(shadowHeight(contacts, -3.95, .05)).toBeDefined();
    contacts.draw(ground, [...row, small, partial], camera);
    expect(shadowHeight(contacts, -8.5, .5)).toBeDefined();
    expect(shadowHeight(contacts, -4.05, .05)).toBeUndefined();
    expect(shadowHeight(contacts, -3.95, .05)).toBeUndefined();
    for (const mesh of [...row, small, partial]) {
        mesh.dispose();
    }
});

it.each(['Bounce', 'Shake'] as const)('follows the rendered whole creation during %s', (name) => {
    const contacts = new ContactShadows();
    const axis = name === 'Bounce' ? 'y' : 'x';
    const whole: ObjectPart = { ...part, whole: true, blocks: [], axis, ability: 'Automatic', clip: createClip(name, axis, 10) };
    const item = { ...block, parts: [whole] };
    const drawing = new CreationMesh(item, new THREE.MeshLambertMaterial());
    const frame = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput);
    const pose = { ...frame.poses[0], animations: [{ id: whole.id, start: 0 }] };
    drawing.play({ pose, tick: name === 'Bounce' ? 30 : 12, reduced: false });
    contacts.draw(ground, [drawing], camera);
    expect(drawing.drawingBounds().min[axis]).toBeGreaterThan(.9);
    expect(shadowHeight(contacts, -.05, .05)).toBeUndefined();
    expect(shadowHeight(contacts, 1.05, .05) !== undefined).toBe(name === 'Shake');
    drawing.dispose();
});

it('adds a denser contact core without spreading the shadow past the drawing', () => {
    const contacts = new ContactShadows();
    const texture = contacts.material.map;
    if (!(texture instanceof THREE.DataTexture) || !(texture.image.data instanceof Uint8Array)) {
        throw Error('Expected a byte texture');
    }
    const pixels = texture.image.data;
    expect(pixels[4 * (15 * 32 + 15) + 3]).toBeGreaterThan(156);
    expect(pixels[3]).toBe(0);
    contacts.material.map!.dispose();
    contacts.material.dispose();
    contacts.geometry.dispose();
});
