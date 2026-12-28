// @vitest-environment happy-dom
import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    computeLifePose,
    computeSparkColours,
    startLifePerformance
} from '../../../../apps/fjordfall/src/scene/life-performance.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('wakes with a camera push, opens eyes and settles, with an immediate still for reduced motion', () => {
    const asleep = computeLifePose('Awaken', 0, false);
    const awake = computeLifePose('Awaken', 1, false);
    expect(asleep.zoom).toBeLessThan(awake.zoom);
    expect(asleep.eyeTick).toBe(152);
    expect(awake.eyeTick).toBeGreaterThan(158);
    expect(computeLifePose('Awaken', .5, false).lift).toBeGreaterThan(awake.lift);
    for (const reaction of ['Awaken', 'Look', 'Bounce', 'Proud', 'Peek'] as const) {
        expect(computeLifePose(reaction, .3, true)).toEqual(awake);
        expect(computeLifePose(reaction, 1, false)).toEqual(awake);
    }
});

it('distinguishes a searching turn, a playful hop, a proud nod and a shy peek', () => {
    expect(computeLifePose('Look', .25, false).yaw * computeLifePose('Look', .75, false).yaw).toBeLessThan(0);
    expect(computeLifePose('Bounce', .25, false).lift).toBeGreaterThan(.15);
    expect(computeLifePose('Proud', .5, false).pitch).toBeLessThan(0);
    expect(computeLifePose('Peek', .5, false).shift).toBeLessThan(-.1);
});

it('budgets one burst in painted colours and disables it for reduced motion', () => {
    const sketch = { ...createSketch(), grid: [2, 0, 3, 2] };
    const budgets = [0, 1, 2, 3].map((level) => computeSparkColours(sketch, level, false));
    expect(new Set(budgets.flat())).toEqual(new Set(['#ffad3c', '#f56726']));
    expect(budgets[0].length).toBeGreaterThan(0);
    expect(budgets[0].length).toBeLessThan(budgets[3].length);
    expect(budgets[3].length).toBeLessThanOrEqual(32);
    expect(computeSparkColours(sketch, 3, true)).toEqual([]);
});

it('uses the resulting voxel paint instead of erased or out-of-depth ink', () => {
    const sketch = { ...createSketch(), depth: 1, grid: [2, 3], overrides: { 0: 0, 4096: 1 } };
    expect(new Set(computeSparkColours(sketch, 0, false))).toEqual(new Set(['#f56726']));
});

it('cancels a skipped greeting and finishes a replay once without leaving sparks or frames behind', () => {
    vi.useFakeTimers();
    try {
        const world = createWorld('home');
        const item = createObject({ ...world, sketch: { ...world.sketch, grid: [1] } }, 'boot', { x: 0, z: 0 });
        const scene = new THREE.Scene();
        const camera = new THREE.OrthographicCamera();
        const pivot = new THREE.Group();
        const renderer = { render: vi.fn() };
        const view = { scene, camera, pivot, renderer, model: { item } };
        const finishedZooms: number[] = [];
        const onFinish = () => finishedZooms.push(camera.zoom);
        const performance = { reaction: 'Awaken', reduced: false, level: 1, onFinish } as const;
        const skip = startLifePerformance(view, performance);
        vi.advanceTimersByTime(500);
        expect(camera.zoom).toBeLessThan(1);
        expect(scene.children.length).toBeGreaterThan(0);
        skip();
        expect(finishedZooms).toEqual([]);
        expect(scene.children).toHaveLength(0);
        const stop = startLifePerformance(view, performance);
        vi.advanceTimersByTime(2200);
        expect(camera.zoom).toBe(1);
        expect(finishedZooms).toEqual([1]);
        expect(vi.getTimerCount()).toBe(0);
        stop();
        expect(scene.children).toHaveLength(0);
    }
    finally {
        vi.useRealTimers();
    }
});
