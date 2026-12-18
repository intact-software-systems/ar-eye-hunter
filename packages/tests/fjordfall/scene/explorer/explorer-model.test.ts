import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaultExplorer, explorerLooks, explorerOptions } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { eyeHeight } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { ExplorerModel } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-model.ts';

function transform(model: ExplorerModel) {
    model.updateMatrixWorld();
    const matrices: number[] = [];
    model.traverse((part) => {
        if (part instanceof THREE.InstancedMesh) {
            matrices.push(...part.matrixWorld.elements);
        }
    });
    return matrices;
}

it('keeps feet grounded and eyes seated visibly against the face or goggles at camera height', () => {
    const widths = new Set<number>();
    for (const look of Object.values(explorerLooks)) {
        const model = new ExplorerModel(look);
        const bounds = new THREE.Box3().setFromObject(model);
        expect(bounds.min.y).toBeCloseTo(0);
        const eyes = model.getObjectByName('Eyes')!;
        expect(eyes.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(eyeHeight);
        const eye = new THREE.Box3().setFromObject(eyes);
        widths.add(eye.max.x);
        const ray = new THREE.Raycaster(new THREE.Vector3(eye.max.x - .04, eyeHeight, -2), new THREE.Vector3(0, 0, 1));
        const hits = ray.intersectObject(model);
        expect(hits[0].object).toBe(eyes);
        const face = hits.find((hit) => hit.object !== eyes)!;
        expect(eye.max.z).toBeGreaterThanOrEqual(face.point.z);
    }
    expect(widths.size).toBe(explorerOptions.body.length);
});

it('blinks and breathes while idle and returns to a still neutral pose for reduced motion', () => {
    const model = new ExplorerModel(defaultExplorer);
    const atRest = transform(model);
    const eyes = model.getObjectByName('Eyes')!;
    model.pose(.6, false, false);
    expect(transform(model)).not.toEqual(atRest);
    for (let frame = 0; frame < 120 && eyes.scale.y === 1; frame++) {
        model.pose(frame / 30, false, false);
    }
    expect(eyes.scale.y).toBeLessThan(1);
    model.pose(1.1, true, true);
    expect(transform(model)).toEqual(atRest);
});

it('shows three distinct ways to travel and never sinks either boot through the ground', () => {
    const poses = new Set<string>();
    for (const movement of explorerOptions.movement) {
        const model = new ExplorerModel({ ...defaultExplorer, movement });
        for (let frame = 0; frame < 30; frame++) {
            model.pose(frame / 30, true, false);
            const bounds = new THREE.Box3().setFromObject(model);
            expect(bounds.min.y).toBeGreaterThan(-.0001);
            if (movement === 'Stride') {
                expect(bounds.min.y).toBeCloseTo(0);
            }
        }
        poses.add(JSON.stringify(transform(model)));
    }
    expect(poses.size).toBe(explorerOptions.movement.length);
});
