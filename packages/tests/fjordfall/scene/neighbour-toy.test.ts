import * as THREE from 'three';
import { expect, it } from 'vitest';

import { mechanismClip } from '../../../../apps/fjordfall/src/parts/mechanism-clip.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { neighbourToy } from '../../../../apps/fjordfall/src/scene/companions/neighbour-toy.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('passes a miniature of a visible nearby harmless drawing, never a friend or machine', () => {
    const world = createWorld('cove');
    const sketch = { ...world.sketch, depth: 1, overrides: { 0: 2, 1: 4 } };
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(58, 1, .025, 300);
    camera.position.set(0, 1.6, 9);
    camera.rotation.x = -.25;
    camera.updateMatrixWorld();
    const objects = new Map<string, CreationMesh>();
    const material = new THREE.MeshLambertMaterial();
    function add(id: string, x: number, design: Partial<WorldObject> = {}) {
        const item = { ...createObject(world, id, { x, z: 6 }), sketch, ...design };
        const mesh = new CreationMesh(item, material);
        mesh.root.position.set(x, 0, 6);
        mesh.build();
        objects.set(id, mesh);
        scene.add(mesh.root);
        return mesh;
    }
    const pair = { visitor: 'fox', resident: 'bear', friends: ['bear', 'fish'] };
    const view = { scene, camera, objects };
    try {
        add('fox', -.85);
        add('bear', .85);
        add('fish', .4);
        const rotor = createPart({ id: 'rotor', name: 'Rotor', blocks: [1], light: '#ffffff' });
        const clip = mechanismClip({ kind: 'Motor', axis: 'x', rpm: 30, backwards: false });
        const machine = add('machine', -.4, { parts: [{ ...rotor, clip }] });
        const before = structuredClone(machine.item);
        expect(neighbourToy(view, pair)).toBeUndefined();
        const ball = add('ball', 0);
        expect(neighbourToy(view, pair)).toBe(ball.item);
        expect(neighbourToy(view, { ...pair, preferred: 'ball' })).toBe(ball.item);
        expect(neighbourToy(view, { ...pair, preferred: 'missing' })).toBeUndefined();
        expect(neighbourToy(view, { ...pair, preferred: null })).toBeUndefined();
        const twin = add('copy', .2, { name: ball.item.name, material: 'Metal' });
        expect(neighbourToy(view, { ...pair, preferred: 'copy' })).toBe(twin.item);
        expect(neighbourToy(view, { ...pair, flyer: true })).toBe(twin.item);
        twin.root.visible = false;
        expect(neighbourToy(view, { ...pair, preferred: 'copy' })).toBeUndefined();
        ball.root.visible = false;
        expect(neighbourToy(view, pair)).toBeUndefined();
        ball.root.visible = true;
        ball.root.position.z = -2;
        expect(neighbourToy(view, pair)).toBeUndefined();
        expect(machine.item).toEqual(before);
    }
    finally {
        for (const mesh of objects.values()) {
            mesh.dispose();
        }
        material.dispose();
    }
});
