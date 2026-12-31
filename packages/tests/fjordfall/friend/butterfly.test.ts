import * as THREE from 'three';
import { expect, it } from 'vitest';

import type { Creature } from '../../../../apps/fjordfall/creature/sketchbook.ts';
import { Butterfly } from '../../../../apps/fjordfall/friend/butterfly.ts';

const outline = [{ x: -1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }];
const eye = { id: 'eye', colour: '#441122', radius: .12, points: [{ x: .1, y: .2, z: .6 }] };
const body: Creature = { raw: outline, outline, colour: '#ff8811', fullness: 1, parts: [eye] };
const friend = { x: -1, y: 1.5, z: -1.6 };

function advance(butterfly: Butterfly, seconds: number, frame: Omit<Butterfly.Frame, 'dt'>) {
    for (let tick = 0; tick < seconds * 30; tick++) {
        butterfly.step({ ...frame, dt: 1 / 30 });
    }
}

it('visits an awake friend, rides on its head and leaves for the opposite flowers', () => {
    const butterfly = new Butterfly();
    advance(butterfly, 2, { friend, body: undefined, reduced: false });
    expect(butterfly.model.position.x).toBeLessThan(-2);
    advance(butterfly, .5, { friend, body, reduced: false });
    expect(butterfly.model.position.x).toBeGreaterThan(-2.8);
    expect(butterfly.perched).toBe(false);
    advance(butterfly, 1.5, { friend, body, reduced: false });
    expect(butterfly.perched).toBe(true);
    const moved = { x: -.3, y: 1.85, z: -.5 };
    advance(butterfly, .2, { friend: moved, body, reduced: false });
    expect(butterfly.model.position.x).toBeCloseTo(moved.x);
    expect(butterfly.model.position.z).toBeCloseTo(moved.z);
    expect(butterfly.model.position.y).toBeGreaterThan(1.85);
    advance(butterfly, 6, { friend, body, reduced: false });
    expect(butterfly.perched).toBe(false);
    expect(butterfly.model.position.x).toBeGreaterThan(2);
});

it('notices long upward strokes from farther away than short ears or long legs', () => {
    const distant = { x: .4, y: 1.5, z: -1.6 };
    for (const tip of [1.2, -2, 2]) {
        const butterfly = new Butterfly();
        const root = Math.sign(tip);
        const part = { ...eye, id: 'part', points: [{ x: 0, y: root, z: 0 }, { x: 0, y: tip, z: 0 }] };
        advance(butterfly, 2, { friend: distant, body: { ...body, parts: [eye, part] }, reduced: true });
        expect(butterfly.perched).toBe(tip === 2);
    }
});

it('returns to the flowers when the friend falls asleep during a visit', () => {
    const butterfly = new Butterfly();
    advance(butterfly, 2, { friend, body, reduced: true });
    expect(butterfly.perched).toBe(true);
    advance(butterfly, .1, { friend, body: undefined, reduced: true });
    expect(butterfly.perched).toBe(false);
    advance(butterfly, 3, { friend, body: undefined, reduced: true });
    expect(butterfly.model.position.x).toBeLessThan(-2);
});

it('flutters its wings in flight and holds a still pose for reduced motion', () => {
    const butterfly = new Butterfly();
    const span = () => new THREE.Box3().setFromObject(butterfly.model, true).getSize(new THREE.Vector3()).x;
    const spans = [];
    for (let tick = 0; tick < 30; tick++) {
        butterfly.step({ dt: 1 / 30, friend, body: undefined, reduced: false });
        spans.push(span());
    }
    expect(Math.max(...spans)).toBeGreaterThan(.85);
    expect(Math.max(...spans) - Math.min(...spans)).toBeGreaterThan(.2);
    advance(butterfly, 1, { friend, body: undefined, reduced: true });
    const still = span();
    const position = butterfly.model.position.clone();
    advance(butterfly, 1, { friend, body: undefined, reduced: true });
    expect(span()).toBeCloseTo(still);
    expect(butterfly.model.position).toEqual(position);
});

it('ignores paint when looking for tall ears', () => {
    const butterfly = new Butterfly();
    const stripe = { ...eye, radius: .055, points: [{ x: 0, y: -.6, z: .6 }, { x: 0, y: .6, z: .6 }] };
    advance(butterfly, 2, { friend: { ...friend, x: .4 }, body: { ...body, parts: [eye, stripe] }, reduced: true });
    expect(butterfly.perched).toBe(false);
});
