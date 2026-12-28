import * as THREE from 'three';
import { expect, it } from 'vitest';

import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';

import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { InventionInterest } from '../../../../apps/fjordfall/src/scene/companions/invention-interest.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { disposeTree } from '../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function scene(plain = false, butterfly = false) {
    const world = createWorld('cove');
    const sketch = { ...world.sketch, depth: 1, overrides: { 0: 2, 1: 4 } };
    const friend = { ...createObject(world, 'friend', { x: -.6, z: 6 }), sketch };
    const wing = createPart({ id: 'wing', name: 'Wing', blocks: [1], light: '#ffffff' });
    const toy = {
        ...friend,
        ...(butterfly ? { travelDesign: { version: 1 as const, wings: travelParts.wings } } : {}),
        id: 'plane',
        name: 'Plane',
        x: .6,
        parts: plain ? undefined : [wing]
    };
    const frame = new SoloPlay({ ...world, objects: [friend, toy] }).advance(0, idleInput);
    const camera = new THREE.PerspectiveCamera(58, 1, .025, 300);
    camera.position.set(0, 1.6, 9);
    camera.rotation.x = -.25;
    camera.updateMatrixWorld();
    const material = new THREE.MeshLambertMaterial();
    const objects = new Map<string, CreationMesh>();
    for (const item of [friend, toy]) {
        const mesh = new CreationMesh(item, material);
        mesh.root.position.set(item.x, 0, item.z);
        mesh.build();
        objects.set(item.id, mesh);
    }
    const interest = new InventionInterest(friend.id);
    const scene = new THREE.Scene();
    for (const mesh of objects.values()) {
        scene.add(mesh.root);
    }
    const view = { objects, camera, scene, reduced: true };
    function dispose() {
        disposeTree(interest);
        for (const mesh of objects.values()) {
            mesh.dispose();
        }
        material.dispose();
    }
    return { interest, frame: { ...frame, prompt: '' }, view, dispose };
}

it('points at a nearby invention without needing a face, reading input or starting it', () => {
    const { interest, frame, view, dispose } = scene();
    const before = structuredClone(frame);
    try {
        interest.draw(frame, view);
        expect(interest.visible).toBe(false);
        interest.draw({ ...frame, tick: 45 }, view);
        expect(interest.visible).toBe(true);
        expect(interest.description).toBe('Your companion noticed Plane');
        const still = interest.instanceMatrix.array.slice();
        interest.draw({ ...frame, tick: 110 }, view);
        expect(interest.instanceMatrix.array).toEqual(still);
        expect(frame).toEqual(before);
        interest.draw({ ...frame, tick: 111, camera: { ...frame.camera, z: frame.camera.z - .1 } }, view);
        expect(interest.visible).toBe(false);
        expect(interest.description).toBeUndefined();
        interest.draw({ ...frame, tick: 700 }, view);
        interest.draw({ ...frame, tick: 760 }, view);
        expect(interest.visible).toBe(false);
    }
    finally {
        dispose();
    }
});

it('waits for a stationary, visible, idle target and ends a brief invitation by itself', () => {
    const { interest, frame, view, dispose } = scene();
    try {
        const plane = view.objects.get('plane')!;
        const active = { ...frame, poses: frame.poses.map((pose) => ({ ...pose, animations: [{ id: 'wing', start: 0 }] })) };
        interest.draw(active, view);
        interest.draw({ ...active, tick: 60 }, view);
        expect(interest.visible).toBe(false);
        plane.root.position.z = 12;
        interest.draw({ ...frame, tick: 80 }, view);
        interest.draw({ ...frame, tick: 130 }, view);
        expect(interest.visible).toBe(false);
        plane.root.position.z = 6;
        interest.draw({ ...frame, tick: 160 }, view);
        plane.root.position.x += .2;
        interest.draw({ ...frame, tick: 205 }, view);
        expect(interest.visible).toBe(false);
        interest.draw({ ...frame, tick: 255 }, view);
        expect(interest.visible).toBe(true);
        interest.draw({ ...frame, tick: 445 }, view);
        expect(interest.visible).toBe(false);
    }
    finally {
        dispose();
    }
});

it('starts a fresh pause after returning to view and yields to another activity', () => {
    const { interest, frame, view, dispose } = scene();
    try {
        const friend = view.objects.get('friend')!;
        friend.root.position.x = -2.1;
        interest.draw(frame, view);
        interest.draw({ ...frame, tick: 240 }, view);
        friend.root.position.x = -.6;
        interest.draw({ ...frame, tick: 250 }, view);
        interest.draw({ ...frame, tick: 300 }, view);
        expect(interest.visible).toBe(true);
        interest.draw({ ...frame, tick: 301 }, { ...view, busy: true });
        expect(interest.visible).toBe(false);
    }
    finally {
        dispose();
    }
});

it('outlines the invitation on bright scenery and lets even a faceless friend lean toward it', () => {
    const { interest, frame, view, dispose } = scene();
    try {
        const animated = { ...view, reduced: false };
        const friend = view.objects.get('friend')!;
        interest.draw(frame, animated);
        interest.draw({ ...frame, tick: 90 }, animated);
        expect.soft(friend.root.rotation.z).toBeLessThan(-.2);
        const colour = new THREE.Color();
        let dark = 0;
        for (let i = 0; i < interest.count; i++) {
            interest.getColorAt(i, colour);
            if (Math.max(colour.r, colour.g, colour.b) < .1) {
                dark++;
            }
        }
        expect(dark).toBeGreaterThan(0);
        expect(dark).toBe(interest.count / 2);
    }
    finally {
        dispose();
    }
});

it('does not point through an opaque wall or cast rays every frame', () => {
    const { interest, frame, view, dispose } = scene();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(.7, 2, .1), new THREE.MeshBasicMaterial());
    wall.position.set(.3, 1, 7.5);
    view.scene.add(wall);
    wall.updateMatrixWorld();
    let casts = 0;
    const cast = wall.raycast.bind(wall);
    wall.raycast = (ray, hits) => {
        casts++;
        cast(ray, hits);
    };
    try {
        for (let tick = 0; tick < 125; tick++) {
            interest.draw({ ...frame, tick }, view);
            expect(interest.visible).toBe(false);
        }
        expect(casts).toBeGreaterThan(0);
        expect(casts).toBeLessThan(12);
    }
    finally {
        disposeTree(wall);
        dispose();
    }
});

it('lets a familiar neighbour join a glance without starting the invention', () => {
    const { interest, frame, view, dispose } = scene();
    const friend = view.objects.get('friend')!;
    const peer = new CreationMesh({ ...friend.item, id: 'other', name: 'Buddy' }, new THREE.MeshLambertMaterial());
    peer.root.position.set(0, 0, 6);
    peer.build();
    view.scene.add(peer.root);
    view.objects.set('other', peer);
    const pair = new InventionInterest('friend', ['other']);
    try {
        for (const glance of [interest, pair]) {
            glance.draw(frame, view);
            glance.draw({ ...frame, tick: 100 }, view);
        }
        expect(pair.description).toContain('Buddy');
        expect(pair.count).toBe(interest.count * 2);
        expect(pair.count).toBeLessThanOrEqual(pair.instanceMatrix.count);
        expect(frame.poses.every((pose) => !pose.animations.length)).toBe(true);
    }
    finally {
        disposeTree(pair);
        dispose();
    }
});
it('offers a moving part once to the walker, then cancels on interruption', () => {
    const { interest, frame, view, dispose } = scene();
    const events: (string | undefined)[] = [];
    try {
        interest.attention = { personality: 'Playful', inspect: (id) => events.push(id) };
        const moving = { ...frame, poses: frame.poses.map((pose) => ({ ...pose, animations: [{ id: 'wing', start: 0 }] })) };
        for (const tick of [0, 60, 80]) {
            interest.draw({ ...moving, tick }, view);
        }
        expect(events).toEqual(['plane']);
        interest.draw({ ...moving, tick: 85 }, { ...view, busy: true });
        expect(events).toEqual(['plane', undefined]);
    }
    finally {
        dispose();
    }
});

it('invites once to a familiar plain toy and releases it on removal', () => {
    const { interest, frame, view, dispose } = scene(true);
    const visits: Array<string | undefined> = [];
    try {
        interest.attention = { personality: 'Playful', favourite: 'plane', inspect: (id) => visits.push(id) };
        interest.draw(frame, view);
        interest.draw({ ...frame, tick: 46 }, view);
        expect(visits).toEqual(['plane']);
        view.objects.get('plane')!.root.visible = false;
        interest.draw({ ...frame, tick: 47 }, view);
        expect(visits).toEqual(['plane', undefined]);
        expect(interest.visible).toBe(false);
    }
    finally {
        dispose();
    }
});

it('hesitates before a shy invitation and interrupts it immediately on a command', () => {
    const { interest, frame, view, dispose } = scene();
    const events: Array<string | undefined> = [];
    try {
        interest.attention = { personality: 'Shy', inspect: (target) => events.push(target) };
        interest.draw(frame, view);
        interest.draw({ ...frame, tick: 44 }, view);
        expect(events).toEqual([]);
        interest.draw({ ...frame, tick: 94 }, view);
        expect(events).toEqual(['plane']);
        interest.draw({ ...frame, tick: 95 }, { ...view, busy: true });
        expect(events).toEqual(['plane', undefined]);
        expect(interest.visible).toBe(false);
    }
    finally {
        dispose();
    }
});

it('notices a perched winged drawing even without a separate animated part', () => {
    const { interest, frame, view, dispose } = scene(true, true);
    const events: Array<string | undefined> = [];
    try {
        interest.attention = { personality: 'Curious', inspect: (target) => events.push(target) };
        interest.draw(frame, view);
        interest.draw({ ...frame, tick: 62 }, view);
        expect(events).toEqual(['plane']);
    }
    finally {
        dispose();
    }
});
