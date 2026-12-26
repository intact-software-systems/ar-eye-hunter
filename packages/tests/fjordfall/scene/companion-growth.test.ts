import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { cabinScale, fitInsideHouse } from '../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const trout = { ...createObject(createWorld('bay'), 'fish', { x: 0, z: 7 }), sketch: createTrout() };

it('adds three successively taller crowns and keeps the same drawing bounds at different scales', () => {
    const paint = new THREE.MeshLambertMaterial();
    for (const scale of [.25, 2]) {
        const original = new CreationMesh({ ...trout, scale }, paint);
        original.build();
        const body = original.drawingBounds();
        let height = body.max.y;
        for (const growth of ['Sprout', 'Bud', 'Bloom'] as const) {
            const friend = new CreationMesh({ ...trout, scale, growth }, paint);
            friend.build();
            const bounds = new THREE.Box3().setFromObject(friend.root);
            expect(bounds.max.y).toBeGreaterThan(height);
            expect(bounds.min.y).toBeCloseTo(body.min.y);
            expect(friend.drawingBounds()).toEqual(body);
            height = bounds.max.y;
            friend.dispose();
        }
        original.dispose();
    }
    paint.dispose();
});

it('anchors the bloom on a lone off-centre block without adding any drawing cells', () => {
    const index = 17 * 64 + 42;
    const sketch = { ...trout.sketch, depth: 1, grid: trout.sketch.grid.map((_, i) => Number(i === index)) };
    const paint = new THREE.MeshLambertMaterial();
    const friend = new CreationMesh({ ...trout, sketch, growth: 'Bloom' }, paint);
    friend.build();
    const body = friend.drawingBounds();
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(friend.root)[0].point.y).toBeGreaterThan(body.max.y);
    expect(friend.pieces.flatMap((piece) => piece.surface.faces)).toHaveLength(6);
    friend.dispose();
    paint.dispose();
});

it('puts the entire flower above a tall drawing and below the cabin beam', () => {
    const tall = { ...trout, sketch: { ...trout.sketch, grid: trout.sketch.grid.map((_, i) => Number(i % 64 === 31)) } };
    const paint = new THREE.MeshLambertMaterial();
    const model = new CreationMesh({ ...tall, growth: 'Bloom' }, paint);
    model.build();
    const body = model.drawingBounds();
    const top = new THREE.Box3().setFromObject(model.root).max.y;
    expect(top).toBeGreaterThan(body.max.y + .29 * body.getSize(new THREE.Vector3()).y);
    const inside = fitInsideHouse(tall, 'Bloom');
    expect(top * (inside.scale ?? 1)).toBeLessThan(1.87 * cabinScale);
    model.dispose();
    paint.dispose();
});
