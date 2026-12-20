import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { computeTravelSize } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { computeSize, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { groundLevel } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('steps');
const walker: WorldObject = {
    ...createObject(world, 'steps', { x: 0, z: 0 }),
    sketch: starter(['B    Y', 'BBBYY', '  Y']),
    forward: 1,
    scale: 1.5,
    abilities: { ...defaults, enabled: ['Drive'] },
    travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0xff3355 } }
};

// Read physical contact from the rendered mesh. A lifted boot must clear the floor while the stance boot stays planted.
function contact(mesh: CreationMesh, prints: THREE.Box3[] = [], blocks?: THREE.Box3[]) {
    const floor = new THREE.Box3();
    mesh.root.updateMatrixWorld(true);
    mesh.travel!.root.traverseVisible((node) => {
        if (!(node instanceof THREE.Mesh)) {
            return;
        }
        const bounds = new THREE.Box3().setFromBufferAttribute(node.geometry.attributes.position);
        const matrix = new THREE.Matrix4();
        for (let i = 0; i < (node instanceof THREE.InstancedMesh ? node.count : 1); i++) {
            if (node instanceof THREE.InstancedMesh) {
                node.getMatrixAt(i, matrix);
            }
            const box = bounds.clone().applyMatrix4(matrix).applyMatrix4(node.matrixWorld);
            blocks?.push(box);
            expect(box.min.y).toBeGreaterThan(-.00001);
            if (box.min.y < .00001) {
                prints.push(box);
                floor.union(box);
            }
        }
    });
    expect(floor.isEmpty()).toBe(false);
    return floor;
}

it('walks on alternating feet without sliding, reverses and rests under reduced motion', () => {
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(walker, material);
    const pose = new SoloPlay({ ...world, objects: [walker] }).advance(0, idleInput).poses[0];
    function step(metres: number, reduced = false) {
        mesh.play({ pose: { ...pose, travel: { metres, flying: false } }, tick: 20, reduced });
        return contact(mesh);
    }
    try {
        mesh.build();
        const height = mesh.drawingBounds().min.y;
        expect(height).toBeGreaterThan(.1);
        const rest = contact(mesh);
        const first = step(.1 * height), next = step(.2 * height), previous = step(-.1 * height);
        expect(first.min.z * first.max.z).toBeGreaterThan(0);
        expect(first.min.z * previous.min.z).toBeLessThan(0);
        expect(next.min.x - first.min.x).toBeCloseTo(.1 * height);
        expect(step(.1 * height)).toEqual(first);
        expect(step(.2 * height, true)).toEqual(rest);
        const size = computeTravelSize(computeSize(computeVolume(walker.sketch)), walker);
        expect(mesh.drawingBounds().max.y).toBeLessThanOrEqual(size.height + .00001);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it.each([0, 1])('crawls on alternating tripods beneath a thin drawing facing %i', (forward) => {
    const shape: WorldObject = {
        ...walker,
        sketch: starter(['WWWWWWWWWWWWWWWW']),
        forward,
        travelDesign: { version: 1, gait: { kind: 'Crawl', tint: 0xff3355 } }
    };
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(shape, material);
    const pose = new SoloPlay({ ...world, objects: [shape] }).advance(0, idleInput).poses[0];
    const size = computeTravelSize(computeSize(computeVolume(shape.sketch)), shape);
    const side = forward === 0 ? 'x' : 'z';
    const direction = forward === 0 ? 'z' : 'x';
    function feet(metres: number, reduced = false) {
        mesh.play({ pose: { ...pose, travel: { metres, flying: false } }, tick: 30, reduced });
        const prints: THREE.Box3[] = [];
        contact(mesh, prints);
        const outer = new THREE.Box3().setFromObject(mesh.root, true);
        expect(outer.max.x).toBeLessThanOrEqual(size.width / 2 + .00001);
        expect(outer.max.z).toBeLessThanOrEqual(size.depth / 2 + .00001);
        expect(outer.max.y).toBeLessThanOrEqual(size.height + .00001);
        return prints.sort((a, b) => a.min[direction] - b.min[direction]).map((print) => Math.sign(print.min[side]));
    }
    try {
        mesh.build();
        const height = mesh.drawingBounds().min.y;
        expect(feet(.2 * height, true)).toHaveLength(6);
        const early = feet(.2 * height);
        expect(early).toEqual([early[0], -early[0], early[0]]);
        expect(feet(-.2 * height)).toEqual(early.map((sign) => -sign));
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it.each(['Walk', 'Crawl'] as const)('%s settles after stopping, holds midair and resumes on reverse', (kind) => {
    const item: WorldObject = { ...walker, travelDesign: { version: 1, gait: { kind, tint: 0xff3355 } } };
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(item, material);
    const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
    mesh.build();
    const distance = mesh.drawingBounds().min.y * .27;
    const feet = kind === 'Walk' ? 2 : 6;
    interface AdvanceInput {
        readonly flying?: boolean;
        readonly metres?: number;
        readonly blocks?: THREE.Box3[];
    }
    function advance(tick: number, { flying = false, metres = distance, blocks }: AdvanceInput = {}) {
        mesh.play({ pose: { ...pose, travel: { metres, flying } }, tick, reduced: false });
        const prints: THREE.Box3[] = [];
        contact(mesh, prints, blocks);
        return prints;
    }
    try {
        const raised: THREE.Box3[] = [], lowering: THREE.Box3[] = [];
        const stepping = advance(10, { blocks: raised });
        expect(stepping).toHaveLength(feet / 2);
        expect(advance(10)).toEqual(stepping);
        expect(advance(50, { flying: true })).toEqual(stepping);
        expect(advance(51)).toEqual(stepping);
        expect(advance(57, { blocks: lowering })).toEqual(stepping);
        const resting = advance(70);
        expect(resting).toHaveLength(feet);
        for (const sole of resting) {
            const footprint = (box: THREE.Box3) => box.min.x === sole.min.x && box.min.z === sole.min.z;
            if (!stepping.some(footprint)) {
                const initial = raised.find(footprint)!.min.y;
                const middle = lowering.find(footprint)!.min.y;
                expect(middle).toBeGreaterThan(0);
                expect(middle).toBeLessThan(initial);
            }
        }
        expect(advance(200)).toEqual(resting);
        expect(advance(201, { metres: -distance })).toHaveLength(feet / 2);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it.each(['Walk', 'Crawl'] as const)('%s settles all soles on its own step instead of clipping a higher ledge', (kind) => {
    const item: WorldObject = { ...walker, travelDesign: { version: 1, gait: { kind, tint: 0xff3355 } } };
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(item, material);
    const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
    const terrain = { ...createTerrain('Blank world', 256, 0), edits: { '-1,0,-1': 'Rock', '0,0,-1': 'Rock', '1,0,-1': 'Rock' } as const };
    mesh.root.position.set(.5, 0, .05);
    try {
        for (let tick = 1; tick <= 24; tick++) {
            mesh.play({ pose, tick, reduced: false, terrain });
        }
        const prints: THREE.Box3[] = [];
        contact(mesh, prints);
        expect(prints).toHaveLength(kind === 'Walk' ? 2 : 6);
        for (const print of prints) {
            expect(groundLevel(terrain, print.getCenter(new THREE.Vector3()))).toBeCloseTo(print.min.y);
            expect(print.min.z).toBeGreaterThanOrEqual(0);
        }
        expect(mesh.root.position.toArray()).toEqual([.5, 0, .05]);
        mesh.root.position.z = 2;
        mesh.play({ pose, tick: 25, reduced: true, terrain });
        expect(contact(mesh).getCenter(new THREE.Vector3()).z).toBeCloseTo(2);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it.each(['Walk', 'Crawl'] as const)('keeps painted %s feet on the ground without mounting extra legs', (kind) => {
    const painted: WorldObject = { ...walker, travelDesign: { version: 1, gait: { kind, tint: 0xff3355, painted: true } } };
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(painted, material);
    try {
        mesh.build();
        expect.soft(mesh.travel?.root.children.length ?? 0).toBe(0);
        expect.soft(mesh.drawingBounds().min.y).toBeCloseTo(0);
        expect(computeTravelSize(computeSize(computeVolume(painted.sketch)), painted).clearance).toBe(0);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});
