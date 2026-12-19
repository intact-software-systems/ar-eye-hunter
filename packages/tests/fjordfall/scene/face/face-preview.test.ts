import * as THREE from 'three';
import { expect, it } from 'vitest';

import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { FacePreview } from '../../../../../apps/fjordfall/src/scene/face/face-preview.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it('keeps unsupported art, a single block and wide sketches in a narrow preview and holds still at zero rate', () => {
    const world = createWorld('bay');
    const camera = new THREE.PerspectiveCamera(58, .82, .025, 300);
    const material = new THREE.MeshLambertMaterial();
    for (const last of [0, 8, 63]) {
        for (const face of [0, 2, 3, 4, 5]) {
            const item = {
                ...createObject(world, 'dot', { x: 0, z: 0 }),
                sketch: { ...world.sketch, depth: 1, overrides: { 0: 1, [last]: 1 } },
                faceDesign: { version: 1, face, style: 'Pair', personality: 'Curious', tint: 0x203dff, flip: false } as const
            };
            const entry = new CreationMesh(item, material);
            entry.build();
            const preview = new FacePreview(entry, camera);
            preview.advance(0, true);
            camera.updateMatrixWorld();
            const bounds = new THREE.Box3().setFromObject(entry.root, true);
            for (const corner of [bounds.min, bounds.max, new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.max.z)]) {
                const point = corner.clone().project(camera);
                expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
            }
            expect(entry.face!.root.getWorldDirection(new THREE.Vector3()).z).toBeCloseTo(1);
            const still = preview.visitor.position.clone();
            preview.advance(.5, true);
            expect(preview.visitor.position).toEqual(still);
            preview.advance(.5, false);
            expect(preview.visitor.position).not.toEqual(still);
            const paused = preview.visitor.position.clone();
            preview.advance(0, false);
            expect(preview.visitor.position).toEqual(paused);
            preview.dispose();
            entry.dispose();
        }
    }
    material.dispose();
});

it('keeps the visiting light within sight of an edge on a scaled drawing', () => {
    const world = createWorld('bay');
    const item = {
        ...createObject(world, 'line', { x: 0, z: 0 }),
        scale: 3,
        sketch: { ...world.sketch, depth: 1, overrides: { 0: 1, 63: 1 } },
        faceDesign: { version: 1, face: 5, style: 'Pair', personality: 'Curious', tint: 0x203dff, flip: false } as const
    };
    const material = new THREE.MeshLambertMaterial();
    const entry = new CreationMesh(item, material);
    entry.build();
    const preview = new FacePreview(entry, new THREE.PerspectiveCamera(58, 1.78, .025, 300));
    preview.advance(0, true);
    const face = entry.face!.root.getWorldPosition(new THREE.Vector3());
    expect(face.distanceTo(preview.visitor.position)).toBeLessThan(4);
    const firstScale = entry.root.scale.x;
    preview.dispose();
    entry.build();
    const reopened = new FacePreview(entry, new THREE.PerspectiveCamera(58, 1.78, .025, 300));
    expect(entry.root.scale.x).toBeCloseTo(firstScale);
    reopened.dispose();
    entry.dispose();
    material.dispose();
});
