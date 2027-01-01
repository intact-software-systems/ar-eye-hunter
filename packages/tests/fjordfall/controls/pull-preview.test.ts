import * as THREE from 'three';
import { expect, it } from 'vitest';

import { SpatialStage } from '../../../../apps/fjordfall/src/controls/profiles/spatial-stage.ts';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const anchor = 32 + 32 * 64;
const item = {
    ...createObject(createWorld('fjord'), 'Box', { x: 0, z: 0 }),
    surface: 'Smooth',
    sketch: { ...createSketch(), depth: 1, overrides: { [anchor]: 3 }, faceInks: { [anchor * 6 + 4]: 2 } }
} as const;
const start = anchor + 15 * 4096;
const pull = {
    item,
    tool: 'Pull',
    pointerType: 'touch',
    backRoom: 15,
    address: anchor * 6 + 4,
    shape: 'Ball',
    points: [start, start - 8 * 4096]
} as const;

function createStage(model: WorldObject = item) {
    const stage = { objects: new Map(), lens: new THREE.PerspectiveCamera(), disposed: false, draw() {} };
    return new SpatialStage(stage, model, { orbit() {} });
}

function preview(stage: SpatialStage) {
    const { children } = stage.view.grid;
    expect(children).toHaveLength(1);
    const mesh = children[0];
    if (!(mesh instanceof THREE.Mesh)) {
        throw Error('Missing preview mesh');
    }
    return mesh;
}

it.each(['Ball', 'Curl', 'Cube', 'Cylinder'] as const)('rounds %s behind the grabbed face while keeping contact and ink', (shape) => {
    const stage = createStage();
    try {
        stage.trace({ ...pull, shape });
        const mesh = preview(stage);
        const normals = mesh.geometry.getAttribute('normal');
        expect(normals.array.some((value: number) => Math.abs(value) > .1 && Math.abs(value) < .9)).toBe(true);
        expect(mesh.material.color.getHex()).toBe(0xffad3c);

        // In this one-cell model the centre of the starting block is at (0, .05, 0).
        const bounds = new THREE.Box3().setFromObject(stage.view.grid, true);
        expect(bounds.max.z).toBeGreaterThanOrEqual(-.0375);
        expect(bounds.max.z).toBeLessThan(shape === 'Curl' ? .05 : 0);
        expect(bounds.min.z).toBeCloseTo(shape === 'Curl' ? -.95 : -.85, 1);
        expect(bounds.getCenter(new THREE.Vector3()).x).toBeCloseTo(shape === 'Curl' ? 0 : -.05, 2);
        expect(item.sketch.overrides).toEqual({ [anchor]: 3 });
    }
    finally {
        stage.dispose();
    }
});

it('releases the rounded preview on replacement, invalid drags and cancellation', () => {
    const stage = createStage();
    const released = new Set<string>();
    try {
        stage.trace(pull);
        preview(stage).geometry.addEventListener('dispose', () => released.add('first'));
        stage.trace({ ...pull, points: [start, start - 6 * 4096] });
        expect(released.has('first')).toBe(true);
        stage.trace({ ...pull, points: [start, start - 4096] });
        expect(stage.view.grid.children).toHaveLength(0);
        stage.trace(pull);
        const mesh = preview(stage);
        mesh.geometry.addEventListener('dispose', () => released.add('geometry'));
        mesh.material.addEventListener('dispose', () => released.add('material'));
        stage.clear();
        expect(stage.view.grid.children).toHaveLength(0);
        expect([...released].sort()).toEqual(['first', 'geometry', 'material']);
    }
    finally {
        stage.dispose();
    }
});

it('keeps blocky pulls and very long curls in one instanced draw', () => {
    const stage = createStage();
    try {
        stage.trace({ ...pull, item: { ...item, surface: undefined } });
        expect(preview(stage)).toBeInstanceOf(THREE.InstancedMesh);
        const points = [start];
        for (let row = 0; row < 64; row += 5) {
            points.push(7 * 4096 + row * 64, 7 * 4096 + row * 64 + 63);
        }
        stage.trace({ ...pull, shape: 'Curl', points });
        const mesh = preview(stage);
        expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
        if (mesh instanceof THREE.InstancedMesh) {
            expect(mesh.count).toBeGreaterThan(4096);
        }
    }
    finally {
        stage.dispose();
    }
});

it('leaves the rim of a pulled cube clear of a hidden diagonal neighbour', () => {
    const block = anchor + 4;
    const part = createPart({ id: 'rim', name: 'Rim', blocks: [block], light: '#fff' });
    const model = {
        ...item,
        sketch: { ...item.sketch, overrides: { [anchor]: 3, [block]: 2 } },
        parts: [{ ...part, hidden: true }]
    };
    const stage = createStage(model);
    try {
        stage.trace({ ...pull, item: model, shape: 'Cube' });
        const mesh = preview(stage);
        // Eight columns centred on the grip span x = -4.5 to +3.5 in grid space.
        const bounds = new THREE.Box3().setFromObject(mesh, true);
        const rim = stage.view.grid.worldToLocal(bounds.max);
        expect(rim.x - 32).toBeCloseTo(3.5, 2);
    }
    finally {
        stage.dispose();
    }
});
