import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaultExplorer, explorerLooks, explorerOptions } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { explorerGestures } from '../../../../../apps/fjordfall/src/play/explorer-gesture.ts';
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

it('gestures on top of a moving pose without drifting or taking over the next frame', () => {
    const model = new ExplorerModel(explorerLooks.Diver);
    model.pose(.7, true, false);
    const walking = transform(model);
    for (const name of explorerGestures) {
        model.gesture(name, .5);
        const held = transform(model);
        expect(held).not.toEqual(walking);
        model.gesture(name, .5);
        expect(transform(model)).toEqual(held);
        for (const end of [-.1, 0, 1, 1.1]) {
            model.gesture(name, end);
            expect(transform(model)).toEqual(walking);
        }
        model.gesture(name, .6);
        model.pose(.7, true, false);
        expect(transform(model)).toEqual(walking);
    }
});

it('sweeps the raised hand in and out twice during a wave', () => {
    const model = new ExplorerModel(defaultExplorer);
    const reach = [.3125, .4375, .5625, .6875].map((progress) => {
        model.gesture('Wave', progress);
        return new THREE.Box3().setFromObject(model).max.x;
    });
    expect(reach[1] - reach[0]).toBeGreaterThan(.1);
    expect(reach[3] - reach[2]).toBeGreaterThan(.1);
});

it('waves with a head turn, bends down on planted feet and hops to celebrate', () => {
    for (const body of explorerOptions.body) {
        const model = new ExplorerModel({ ...defaultExplorer, body });
        const eyes = model.getObjectByName('Eyes')!;
        const point = new THREE.Vector3();
        for (const name of explorerGestures) {
            for (let frame = 0; frame <= 30; frame++) {
                model.gesture(name, frame / 30);
                const floor = new THREE.Box3().setFromObject(model).min.y;
                if (name === 'Celebrate') {
                    expect(floor).toBeGreaterThanOrEqual(-.0001);
                    if (frame === 15) {
                        expect(floor).toBeGreaterThan(.12);
                    }
                }
                else {
                    expect(floor).toBeCloseTo(0);
                }
            }
        }
        model.gesture('Crouch', .5);
        expect(eyes.getWorldPosition(point).y).toBeLessThan(eyeHeight - .1);
        model.gesture('Wave', .5);
        expect(Math.abs(eyes.getWorldDirection(point).x)).toBeGreaterThan(.1);
        expect(new THREE.Box3().setFromObject(model).max.x).toBeGreaterThan(.6);
    }
});
