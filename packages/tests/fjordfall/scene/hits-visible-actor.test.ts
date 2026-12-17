import * as THREE from 'three';
import { expect, it } from 'vitest';

import { hitsVisibleActor } from '../../../../apps/fjordfall/src/scene/hits-visible-actor.ts';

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
