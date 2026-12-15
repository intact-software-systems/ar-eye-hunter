import * as THREE from 'three';
import { expect, it } from 'vitest';
import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { computeTravelSize } from '../../../../apps/fjordfall/src/abilities/travel-parts.ts';
import { computeSize, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter } from '../../../../apps/fjordfall/src/drawing/starters.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creation-mesh.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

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
function contact(mesh: CreationMesh, prints: THREE.Box3[] = []) {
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
        mesh.play({ ...pose, travel: { metres, flying: false } }, 20, reduced);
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
        mesh.play({ ...pose, travel: { metres, flying: false } }, 30, reduced);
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
