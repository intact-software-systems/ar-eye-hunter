import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createLandscape } from '../../../../apps/fjordfall/src/scene/landscape/create-landscape.ts';
import { LandscapeEffects } from '../../../../apps/fjordfall/src/scene/landscape/landscape-effects.ts';

function meshes(scene: THREE.Scene) {
    const visible: THREE.Mesh[] = [];
    scene.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            visible.push(node);
        }
    });
    return visible;
}

it('adds detail in steps without replacing or moving the underlying landscape or covering other worlds', () => {
    const scene = new THREE.Scene();
    createLandscape(scene);
    const original = meshes(scene);
    const effects = new LandscapeEffects(scene);
    let previous = original.length;
    effects.configure(0, true, false);
    expect(meshes(scene)).toEqual(original);
    for (const level of [1, 2, 3] as const) {
        effects.configure(level, true, false);
        const count = meshes(scene).length;
        expect(count).toBeGreaterThan(previous);
        effects.configure(level, true, false);
        expect(meshes(scene)).toHaveLength(count);
        previous = count;
        effects.configure(level, false, false);
        expect(meshes(scene)).toEqual(original);
    }
    effects.dispose();
});

it('animates water and clouds from absolute time and holds them still under reduced motion', () => {
    const scene = new THREE.Scene();
    createLandscape(scene);
    const effects = new LandscapeEffects(scene);
    effects.configure(3, true, false);
    const clouds = scene.getObjectByName('Cloud bank')!;
    const water = scene.getObjectByName('Fjord water') as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
    const sample = (time: number) => {
        effects.animate(time);
        return { sky: clouds.position.x, water: water.material.uniforms.time.value };
    };
    const start = sample(0);
    const moving = sample(4);
    expect(moving.sky).not.toBe(start.sky);
    expect(moving.water).not.toBe(start.water);
    expect(sample(4)).toEqual(moving);
    effects.configure(3, true, true);
    expect(sample(20)).toEqual(sample(30));
    effects.dispose();
});

it('keeps bridge contact shadows on the deck instead of floating over the water', () => {
    const scene = new THREE.Scene();
    createLandscape(scene);
    const effects = new LandscapeEffects(scene);
    effects.configure(2, true, false);
    const shadows = meshes(scene).find((mesh) =>
        mesh instanceof THREE.InstancedMesh &&
        mesh.material instanceof THREE.MeshBasicMaterial && mesh.material.transparent
    ) as THREE.InstancedMesh;
    shadows.geometry.computeBoundingBox();
    const transform = new THREE.Matrix4();
    let deck = 0;
    for (let i = 0; i < shadows.count; i++) {
        shadows.getMatrixAt(i, transform);
        const bounds = shadows.geometry.boundingBox!.clone().applyMatrix4(transform);
        if (bounds.max.y < 0.1) {
            deck++;
            expect(bounds.min.x).toBeGreaterThanOrEqual(-3);
            expect(bounds.max.x).toBeLessThanOrEqual(3);
        }
    }
    expect(deck).toBeGreaterThan(0);
    effects.dispose();
});

it('reuses GPU resources across quality switches and disposes only the effects on teardown', () => {
    const scene = new THREE.Scene();
    createLandscape(scene);
    const original = meshes(scene);
    const effects = new LandscapeEffects(scene);
    effects.configure(3, true, false);
    const resources = new Set<THREE.EventDispatcher<{ dispose: object; }>>();
    for (const mesh of meshes(scene)) {
        if (original.includes(mesh)) {
            continue;
        }
        resources.add(mesh.geometry);
        if (mesh instanceof THREE.InstancedMesh) {
            resources.add(mesh);
        }
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            resources.add(material);
            if (material.map) {
                resources.add(material.map);
            }
        }
    }
    expect(resources.size).toBeGreaterThan(0);
    const counts = [...resources].map((resource) => {
        let count = 0;
        resource.addEventListener('dispose', () => count++);
        return () => count;
    });
    const full = meshes(scene).map((mesh) => mesh.uuid);
    for (let cycle = 0; cycle < 4; cycle++) {
        effects.configure(0, true, false);
        effects.configure(3, true, false);
    }
    expect(meshes(scene).map((mesh) => mesh.uuid)).toEqual(full);
    expect(counts.every((count) => count() === 0)).toBe(true);
    effects.dispose();
    effects.dispose();
    expect(counts.every((count) => count() === 1)).toBe(true);
    expect(meshes(scene)).toEqual(original);
});
