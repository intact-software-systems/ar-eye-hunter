import * as THREE from 'three';
import { expect, it } from 'vitest';

import { hitsVisibleActor, visibleCreations } from '../../../../apps/fjordfall/src/scene/hits-visible-actor.ts';

it('selects the visible actor through water but never through another drawing or a hidden parent', () => {
    const scene = new THREE.Scene();
    const actor = new THREE.Group();
    actor.add(new THREE.Mesh(new THREE.BoxGeometry()));
    const front = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    front.position.z = 2;
    scene.add(actor, front);
    scene.updateMatrixWorld();
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 4), new THREE.Vector3(0, 0, -1));
    expect(hitsVisibleActor(ray, scene, actor)).toBe(false);
    expect(hitsVisibleActor(ray, scene, front)).toBe(true);
    front.material.transparent = true;
    front.material.opacity = .15;
    front.material.depthWrite = false;
    expect(hitsVisibleActor(ray, scene, actor)).toBe(true);
    actor.visible = false;
    expect(hitsVisibleActor(ray, scene, actor)).toBe(false);
    actor.visible = true;
    ray.ray.origin.x = 2;
    expect(hitsVisibleActor(ray, scene, actor)).toBe(false);
});

it('lists each overlapping creation once in depth order, stopping at opaque scenery', () => {
    const scene = new THREE.Scene();
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1));
    function add(z: number) {
        const root = new THREE.Group();
        root.add(new THREE.Mesh(new THREE.BoxGeometry()), new THREE.Mesh(new THREE.BoxGeometry()));
        root.position.z = z;
        scene.add(root);
        return root;
    }
    const front = add(5), back = add(2), hidden = add(0);
    const cliff = add(1);
    const water = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({ transparent: true, depthWrite: false }));
    water.position.z = 7;
    scene.add(water);
    scene.updateMatrixWorld();
    const roots = new Map([[back, 'back'], [hidden, 'hidden'], [front, 'front']]);
    expect(visibleCreations(ray, scene, roots)).toEqual(['front', 'back']);
    front.visible = false;
    cliff.visible = false;
    expect(visibleCreations(ray, scene, roots)).toEqual(['back', 'hidden']);
});
