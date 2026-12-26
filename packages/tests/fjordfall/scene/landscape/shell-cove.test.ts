import * as THREE from 'three';
import { expect, it } from 'vitest';

import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { ShellCove } from '../../../../../apps/fjordfall/src/scene/landscape/cove/shell-cove.ts';
import { shellBank } from '../../../../../apps/fjordfall/src/terrain/shell-bank.ts';

const wake = { x: 13.5, z: 27.5, tick: 12 };
const approach = { tick: wake.tick, reduced: false, residents: true, wake };

it('the seal and foam start at the first ripple and keep approaching the shell as new ripples arrive', () => {
    const cove = new ShellCove();
    const foam = cove.getObjectByName('Shell foam')!;
    const seal = cove.getObjectByName('Curious seal')!;
    cove.draw(approach);
    expect(foam.position.x).toBeCloseTo(wake.x);
    expect(foam.position.z).toBeCloseTo(wake.z);
    expect(seal.visible).toBe(true);
    const distance = () => Math.hypot(foam.position.x - shellBank.x, foam.position.z - shellBank.z);
    const start = distance();
    const later = { ...wake, tick: 252, x: 16 };
    cove.draw({ ...approach, tick: later.tick, wake: later });
    expect(distance()).toBeLessThan(start * .75);
    expect(distance()).toBeGreaterThan(start * .25);
    expect(seal.position.distanceTo(foam.position)).toBeLessThan(1);
    cove.draw({ ...approach, tick: 492, wake: later });
    expect(distance()).toBeLessThan(2);
    expect(foam.position.z).toBeGreaterThan(18);
    cove.draw({ ...approach, tick: 900, wake: undefined });
    expect(seal.visible).toBe(false);
    cove.draw({ ...approach, tick: 902, wake: { x: -3, z: 20, tick: 902 } });
    expect(foam.position.x).toBeCloseTo(-3);
    disposeTree(cove);
});

it('a quiet cove still leaves a visible surface trail and reduced motion keeps the clue at the bank', () => {
    const cove = new ShellCove();
    const foam = cove.getObjectByName('Shell foam')!;
    const seal = cove.getObjectByName('Curious seal')!;
    const rock = cove.getObjectByName('Split rock')!;
    const quiet = { ...approach, residents: false };
    cove.draw(quiet);
    const start = foam.position.clone();
    cove.draw({ ...quiet, tick: 120 });
    expect(seal.visible).toBe(false);
    expect(foam.position.x).toBeLessThan(start.x);
    expect(foam.visible).toBe(true);
    const surface = new THREE.Box3().setFromObject(foam);
    expect(surface.min.y).toBeLessThan(0);
    expect(surface.max.y).toBeGreaterThan(0);
    expect(new THREE.Box3().setFromObject(rock).max.y).toBeGreaterThan(1);
    cove.draw({ ...quiet, reduced: true });
    expect(foam.position.x).toBeCloseTo(shellBank.x);
    foam.updateWorldMatrix(true, false);
    const rest = foam.matrixWorld.clone();
    cove.draw({ ...quiet, reduced: true, tick: 380 });
    foam.updateWorldMatrix(true, false);
    expect(foam.matrixWorld).toEqual(rest);
    disposeTree(cove);
});

it('the seal peeks ahead of the first ripple without sitting on the trout', () => {
    const cove = new ShellCove();
    cove.draw(approach);
    const seal = cove.getObjectByName('Curious seal')!;
    const towardsShell = new THREE.Vector2(shellBank.x - wake.x, shellBank.z - wake.z).normalize();
    const offset = new THREE.Vector2(seal.position.x - wake.x, seal.position.z - wake.z);
    expect(offset.dot(towardsShell)).toBeGreaterThan(1);
    disposeTree(cove);
});

it('the overlapping gold ribs have distinct faces on both sides of the shell', () => {
    const cove = new ShellCove();
    const rock = cove.getObjectByName('Split rock')!;
    rock.updateWorldMatrix(true, true);
    for (const side of [1, -1]) {
        const ray = new THREE.Raycaster(
            new THREE.Vector3(shellBank.x + .05, .53, shellBank.z + side * 2),
            new THREE.Vector3(0, 0, -side)
        );
        const hits = ray.intersectObject(rock);
        expect(hits.length).toBeGreaterThan(1);
        expect(hits[1].distance - hits[0].distance).toBeGreaterThan(.001);
    }
    disposeTree(cove);
});
