import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaultExplorer, explorerLooks, explorerOptions } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { explorerGestures } from '../../../../../apps/fjordfall/src/play/explorer-gesture.ts';
import { eyeHeight } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { ExplorerModel, type ExplorerResponse } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-model.ts';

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
    model.pose(.6, { walking: false, reduced: false });
    expect(transform(model)).not.toEqual(atRest);
    for (let frame = 0; frame < 120 && eyes.scale.y === 1; frame++) {
        model.pose(frame / 30, { walking: false, reduced: false });
    }
    expect(eyes.scale.y).toBeLessThan(1);
    model.pose(1.1, { walking: true, reduced: true });
    expect(transform(model)).toEqual(atRest);
});

it('shows three distinct ways to travel and never sinks either boot through the ground', () => {
    const poses = new Set<string>();
    for (const movement of explorerOptions.movement) {
        const model = new ExplorerModel({ ...defaultExplorer, movement });
        for (let frame = 0; frame < 30; frame++) {
            model.pose(frame / 30, { walking: true, reduced: false });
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
    model.pose(.7, { walking: true, reduced: false });
    const walking = transform(model);
    for (const name of explorerGestures) {
        model.pose(.7, { walking: true, reduced: false, gesture: { name, progress: .5 } });
        const held = transform(model);
        expect(held).not.toEqual(walking);
        model.pose(.7, { walking: true, reduced: false, gesture: { name, progress: .5 } });
        expect(transform(model)).toEqual(held);
        for (const end of [-.1, 0, 1, 1.1]) {
            model.pose(.7, { walking: true, reduced: false, gesture: { name, progress: end } });
            expect(transform(model)).toEqual(walking);
        }
        model.pose(.7, { walking: true, reduced: false, gesture: { name, progress: .6 } });
        model.pose(.7, { walking: true, reduced: false });
        expect(transform(model)).toEqual(walking);
    }
});

it('sweeps the raised hand in and out twice during a wave', () => {
    const model = new ExplorerModel(defaultExplorer);
    const reach = [.3125, .4375, .5625, .6875].map((progress) => {
        model.pose(0, { walking: false, reduced: false, gesture: { name: 'Wave', progress } });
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
                model.pose(0, { walking: false, reduced: false, gesture: { name, progress: frame / 30 } });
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
        model.pose(0, { walking: false, reduced: false, gesture: { name: 'Crouch', progress: .5 } });
        expect(eyes.getWorldPosition(point).y).toBeLessThan(eyeHeight - .1);
        model.pose(0, { walking: false, reduced: false, gesture: { name: 'Wave', progress: .5 } });
        expect(Math.abs(eyes.getWorldDirection(point).x)).toBeGreaterThan(.1);
        expect(new THREE.Box3().setFromObject(model).max.x).toBeGreaterThan(.6);
    }
});

const rest: ExplorerResponse = {
    carrying: false,
    airborne: false,
    swimming: false,
    diving: false,
    riding: false,
    running: false,
    climbing: false,
    snow: false,
    breeze: 0,
    look: 0
};

it('turns toward a companion and catches the breeze without accumulating transforms', () => {
    const model = new ExplorerModel(defaultExplorer);
    model.position.set(2, 3, 4);
    model.pose(.4, { walking: false, reduced: false });
    const neutral = transform(model);
    const eyes = model.getObjectByName('Eyes')!;
    const wind = { ...rest, breeze: 1, look: .6 };
    model.pose(.4, { walking: false, reduced: false, context: wind });
    expect(eyes.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(Math.sin(.6));
    const turned = transform(model);
    model.pose(.4, { walking: false, reduced: false, context: wind });
    expect(transform(model)).toEqual(turned);
    model.pose(.4, { walking: false, reduced: false, context: { ...wind, breeze: -1 } });
    expect(transform(model)).not.toEqual(turned);
    model.pose(.4, { walking: false, reduced: false, context: rest });
    expect(transform(model)).toEqual(neutral);
    expect(model.position.toArray()).toEqual([2, 3, 4]);
    const scarf = model.getObjectByName('Scarf')!;
    model.pose(.4, { walking: false, reduced: false, context: wind });
    const first = scarf.rotation.z;
    model.pose(.9, { walking: false, reduced: false, context: wind });
    expect(scarf.rotation.z).toBeGreaterThan(0);
    expect(scarf.rotation.z).not.toBeCloseTo(first);
});

it('swings the arms back and forth more often when running', () => {
    const model = new ExplorerModel(defaultExplorer);
    const arm = model.getObjectByName('Sleeve')!;
    function swings(running: boolean) {
        let count = 0;
        let previous = 0;
        for (let tick = 0; tick < 60; tick++) {
            model.pose(tick / 30, { walking: true, reduced: false, context: { ...rest, running } });
            if (arm.rotation.x * previous < 0) {
                count++;
            }
            previous = arm.rotation.x;
        }
        return count;
    }
    expect(swings(true)).toBeGreaterThan(swings(false));
});

it('keeps one sole planted on a step or ride, holds a load out front and tucks both legs in air', () => {
    for (const body of explorerOptions.body) {
        const model = new ExplorerModel({ ...defaultExplorer, body });
        for (const state of [{ climbing: true }, { riding: true }, { snow: true }, { running: true }]) {
            for (let tick = 0; tick < 24; tick++) {
                model.pose(tick / 24, { walking: true, reduced: false, context: { ...rest, ...state } });
                expect(new THREE.Box3().setFromObject(model).min.y).toBeCloseTo(0);
            }
        }
        model.pose(.3, { walking: true, reduced: false, context: { ...rest, carrying: true } });
        expect(new THREE.Box3().setFromObject(model).min.z).toBeLessThan(-.4);
        const hands = model.getObjectsByProperty('name', 'Sleeve');
        expect(hands).toHaveLength(2);
        for (const hand of hands) {
            expect(hand.rotation.x).toBeGreaterThan(1);
        }
        const load = transform(model);
        model.pose(.7, { walking: true, reduced: false, context: { ...rest, carrying: true } });
        expect(transform(model)).not.toEqual(load);
        model.pose(.7, { walking: true, reduced: false, context: { ...rest, airborne: true } });
        expect(new THREE.Box3().setFromObject(model).min.y).toBeGreaterThan(.08);
    }
});

it('swims with eyes above the water, kicks below it and clears the lakebed while diving', () => {
    const swim = { ...rest, swimming: true };
    for (const look of Object.values(explorerLooks)) {
        const model = new ExplorerModel(look);
        const eyes = model.getObjectByName('Eyes')!;
        const neutral = transform(model);
        for (let tick = 0; tick < 30; tick++) {
            model.pose(tick / 30, { walking: true, reduced: false, context: swim });
            const height = eyes.getWorldPosition(new THREE.Vector3()).y;
            expect(height).toBeGreaterThan(.05);
            expect(height).toBeLessThan(.35);
            expect(new THREE.Box3().setFromObject(model).min.y).toBeLessThan(-.3);
            model.pose(tick / 30, { walking: true, reduced: false, context: { ...swim, diving: true } });
            expect(new THREE.Box3().setFromObject(model).min.y).toBeGreaterThan(0);
        }
        model.pose(0, { walking: false, reduced: true });
        expect(transform(model)).toEqual(neutral);
    }
});

it('holds each activity steady with reduced motion and keeps the poses distinct', () => {
    const model = new ExplorerModel(defaultExplorer);
    const poses = new Set<string>();
    const activities = [
        {},
        { riding: true },
        { airborne: true },
        { swimming: true },
        { carrying: true },
        { climbing: true },
        { running: true },
        { snow: true }
    ];
    for (const activity of activities) {
        const context = { ...rest, ...activity, breeze: .8 };
        model.pose(.1, { walking: true, reduced: true, context });
        const held = transform(model);
        model.pose(2, { walking: true, reduced: true, context });
        expect(transform(model)).toEqual(held);
        poses.add(JSON.stringify(held));
    }
    expect(poses.size).toBe(activities.length);
});
