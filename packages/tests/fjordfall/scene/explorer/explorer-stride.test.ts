import { expect, it } from 'vitest';

import { ExplorerStride } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-stride.ts';

it('holds steps between simulation ticks and distinguishes a fast run from a teleport', () => {
    const stride = new ExplorerStride();
    const at = (x: number, time: number) => stride.sample({ x, y: 0, z: 0 }, time, false);
    expect(at(0, 0).moving).toBe(false);
    expect(at(1 / 60, 1 / 60)).toMatchObject({ moving: true, running: false });
    expect(at(1 / 60, 1 / 60).moving).toBe(true);
    expect(at(5 / 60, 2 / 60).running).toBe(true);
    expect(at(5 / 60, .3).moving).toBe(false);
    expect(at(12, .32)).toMatchObject({ moving: false, running: false });
});

it('steps onto higher ground, excluding airborne and downhill travel', () => {
    const stride = new ExplorerStride();
    stride.sample({ x: 1, y: 0, z: 1 }, 1, false);
    expect(stride.sample({ x: 1.05, y: 1, z: 1 }, 1.02, false).climbing).toBe(true);
    expect(stride.sample({ x: 1.2, y: 1, z: 1 }, 1.12, false).climbing).toBe(true);
    expect(stride.sample({ x: 1.5, y: 0, z: 1 }, 1.45, false).climbing).toBe(false);
    expect(stride.sample({ x: 1.6, y: 1, z: 1 }, 1.48, true).climbing).toBe(false);
});

it('counts ground metres only once per step, ignoring air, pauses and jumps in position', () => {
    const stride = new ExplorerStride();
    const step = (x: number, time: number, air = false) => stride.sample({ x, y: 0, z: 0 }, time, air).metres;
    expect(step(2, 0)).toBe(0);
    expect(step(2.2, .1)).toBeCloseTo(.2);
    expect(step(2.2, .1)).toBeCloseTo(.2);
    expect(step(2.4, .2, true)).toBeCloseTo(.2);
    expect(step(9, .3)).toBeCloseTo(.2);
    expect(step(10, .8)).toBeCloseTo(.2);
    expect(step(9.7, .9)).toBeCloseTo(.5);
});
