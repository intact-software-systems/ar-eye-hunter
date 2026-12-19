import * as THREE from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { instantiate } from '../../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { Wildlife } from '../../../../../apps/fjordfall/src/scene/wildlife/wildlife.ts';
import { editTerrain } from '../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../game-assets/three/three-rigid-models.ts';

function watch(landscape: Parameters<typeof starterTerrain>[0]) {
    const terrain = starterTerrain(landscape);
    const models = new ThreeRigidModels({ files: {}, baseUrl: '', fetch, parse: parseRigidModel });
    const wildlife = new Wildlife(models, () => {});
    const frame = new SoloPlay({ ...createWorld('woods'), terrain }).advance(0, idleInput);
    const view: Wildlife.View = { frame, terrain, flowers: [], level: 2, reduced: false, night: false, companion: undefined };
    wildlife.draw(view);
    function at(seconds: number, changes: Partial<Wildlife.View> = {}) {
        wildlife.draw({ ...view, frame: { ...frame, tick: 60 * seconds }, ...changes });
        wildlife.root.updateMatrixWorld();
        const visible = new Map<string, number[]>();
        wildlife.root.traverseVisible((node) => {
            if (node instanceof THREE.Mesh) {
                visible.set(node.name, node.matrixWorld.toArray());
            }
        });
        return visible;
    }
    return { at, wildlife, view };
}

it('allocates offline animal vertices only for a visible visitor and reuses them across jumps', () => {
    const { at, wildlife } = watch('Fjordfall');
    const names = ['Fish', 'Rabbit', 'Whale', 'Puffin'];
    function shapes() {
        const buffers = new Map<string, THREE.BufferGeometry>();
        wildlife.root.traverse((node) => {
            if (node instanceof THREE.Mesh && names.includes(node.name) && node.geometry.hasAttribute('position')) {
                buffers.set(node.name, node.geometry);
            }
        });
        return buffers;
    }
    try {
        expect(shapes().size).toBe(0);
        at(2);
        const first = shapes();
        expect([...first.keys()]).toEqual(['Fish']);
        at(16);
        expect(shapes().get('Fish')).toBe(first.get('Fish'));
    }
    finally {
        wildlife.dispose();
    }
});

it('waits for stillness, poses without an asset connection, freezes and yields to walking and prompts', () => {
    const { at, wildlife, view } = watch('Highlands');
    try {
        expect(at(.4).size).toBe(0);
        const flying = at(2);
        expect(flying.has('Puffin')).toBe(true);
        const landed = at(5);
        expect(landed.get('Puffin')).not.toEqual(flying.get('Puffin'));
        expect(at(5)).toEqual(landed);
        expect(at(6, { frame: { ...view.frame, tick: 360, prompt: 'Pick up' } }).size).toBe(0);
        expect(at(7, { frame: { ...view.frame, tick: 420, camera: { ...view.frame.camera, x: 1 } } }).size).toBe(0);
    }
    finally {
        wildlife.dispose();
    }
});

it.each([2.3, 11.9])('keeps the puffin clear of Wood along its flight at %s seconds', (seconds) => {
    const { at, wildlife, view } = watch('Highlands');
    try {
        const flight = at(seconds).get('Puffin')!;
        const body = new THREE.Vector3(0, .15, 0).applyMatrix4(new THREE.Matrix4().fromArray(flight));
        const terrain = editTerrain(view.terrain, body.floor(), { mode: 'Place', radius: 0, material: 'Wood' });
        wildlife.reset();
        at(0, { terrain });
        expect(at(seconds, { terrain }).get('Puffin')).not.toEqual(flight);
    }
    finally {
        wildlife.dispose();
    }
});

it.each([2.3, 11.9])('yields the puffin flight path to a moving drawing at %s seconds', (seconds) => {
    const { at, wildlife, view } = watch('Archipelago');
    try {
        const flight = at(seconds).get('Puffin')!;
        const pose = { id: 'kite', x: flight[12], y: flight[13], z: flight[14], animations: [], rx: 0, rz: 0, yaw: 0, lit: false };
        expect(at(seconds, { frame: { ...view.frame, tick: seconds * 60, poses: [pose] } }).size).toBe(0);
        expect(at(seconds).get('Puffin')).toEqual(flight);
    }
    finally {
        wildlife.dispose();
    }
});

it('separates the salmon jump and distant surfacing, and keeps blank worlds empty', () => {
    const { at, wildlife } = watch('Fjordfall');
    try {
        const jump = at(2);
        expect(jump.get('Fish')?.[13]).toBeGreaterThan(0);
        const surface = at(6);
        expect(surface.has('Fish')).toBe(false);
        expect(surface.get('Whale')?.[14]).toBeLessThan(-12);
        expect(at(7, { terrain: starterTerrain('Blank world') }).size).toBe(0);
    }
    finally {
        wildlife.dispose();
    }
});

it('holds a whale in open water and a salmon above the shallows when rocks block the whale', () => {
    const { at, wildlife, view } = watch('Fjordfall');
    try {
        const open = at(2, { reduced: true });
        expect(open.has('Whale')).toBe(true);
        expect(at(10, { reduced: true })).toEqual(open);

        const { x, z } = view.frame.camera;
        let terrain = view.terrain;
        for (const ahead of [28, 37]) {
            const rock = { x: Math.floor(x) + 3, y: 0, z: Math.floor(z) - ahead };
            terrain = editTerrain(terrain, rock, { mode: 'Boulder', radius: 0, material: 'Rock' });
        }
        wildlife.reset();
        at(0, { terrain });
        expect(at(2, { terrain }).has('Fish')).toBe(true);
        expect(at(6, { terrain }).size).toBe(0);
        const still = at(7, { terrain, reduced: true });
        expect(still.get('Fish')?.[13]).toBeGreaterThan(0);
        expect(at(18, { terrain, reduced: true })).toEqual(still);
        expect(at(20, { terrain }).size).toBe(0);
    }
    finally {
        wildlife.dispose();
    }
});

it('keeps cover on untouched ground and clears it for placement, including a moving creation', () => {
    const { at, view, wildlife } = watch('Snowlands');
    try {
        const resting = at(3, { reduced: true, level: 0 });
        expect(resting.get('Rabbit')).toBeDefined();
        expect(at(10, { reduced: true, level: 0 })).toEqual(resting);
        const tucked = at(10);
        const visible = resting.get('Rabbit')!;
        expect(tucked.get('Rabbit')![12]).toBeLessThan(visible[12] - .6);
        const item = { ...createObject(createWorld('snow'), 'sled', { x: 8, z: 6 }), sketch: createTrout() };
        wildlife.reserve([item]);
        const pose = { id: item.id, x: visible[12], y: 0, z: visible[14], animations: [], rx: 0, rz: 0, yaw: 0, lit: false };
        expect(at(11, { frame: { ...view.frame, tick: 660, poses: [pose] } }).size).toBe(0);
        const terrain = editTerrain(view.terrain, { x: Math.floor(pose.x), z: Math.floor(pose.z), y: 0 }, { mode: 'Place', radius: 0, material: 'Wood' });
        wildlife.reset();
        at(12, { terrain });
        expect(at(15, { terrain }).size).toBe(0);
    }
    finally {
        wildlife.dispose();
    }
});

it('lands only on a visible bloom and leaves when the meadow is removed', () => {
    const { at, wildlife } = watch('Grasslands');
    try {
        const flowers = [{ x: 0, z: 6, y: 0, scale: 1, turn: 0 }];
        expect(at(2).size).toBe(0);
        const approach = at(2, { flowers });
        const landed = at(5, { flowers });
        expect(landed.size).toBeGreaterThan(0);
        expect(landed).not.toEqual(approach);
        for (const transform of landed.values()) {
            expect(transform[13]).toBeGreaterThan(.45);
            expect(transform[13]).toBeLessThan(.75);
        }
        expect(at(6).size).toBe(0);
    }
    finally {
        wildlife.dispose();
    }
});

it('leaves a flower alone when the butterfly would fly through the neighbouring wall', () => {
    const { at, wildlife, view } = watch('Grasslands');
    try {
        const flowers = [{ x: .26, z: 6.43, y: 0, scale: 1, turn: 0 }];
        const terrain = editTerrain(view.terrain, { x: -1, y: 1, z: 6 }, { mode: 'Place', radius: 0, material: 'Wood' });
        expect(at(9.6, { flowers }).size).toBeGreaterThan(0);
        wildlife.reset();
        at(0, { terrain, flowers });
        expect(at(9.6, { terrain, flowers }).size).toBe(0);
    }
    finally {
        wildlife.dispose();
    }
});

it('gathers a bounded swarm around a present companion only at night and freezes its orbit', () => {
    const { at, wildlife } = watch('Fjordfall');
    const material = new THREE.MeshLambertMaterial();
    const item = { ...createObject(createWorld('pier'), 'buddy', { x: 0, z: 5 }), sketch: createTrout() };
    const companion = new CreationMesh(item, material);
    companion.root.position.set(0, 0, 5);
    const dusk = { companion, night: true };
    function positions() {
        const distance: number[] = [];
        const matrix = new THREE.Matrix4();
        wildlife.root.traverseVisible((node) => {
            if (node instanceof THREE.InstancedMesh) {
                for (let i = 0; i < node.count; i++) {
                    node.getMatrixAt(i, matrix);
                    distance.push(Math.hypot(matrix.elements[12], matrix.elements[14]));
                }
            }
        });
        return distance;
    }
    try {
        expect(at(2, { night: true }).size).toBe(0);
        at(2, dusk);
        const loose = positions();
        at(6, dusk);
        const close = positions();
        expect(close.length).toBeGreaterThan(0);
        expect(close.length).toBeLessThanOrEqual(12);
        expect(Math.max(...close)).toBeLessThan(Math.min(...loose));
        at(6, dusk);
        expect(positions()).toEqual(close);
        at(8, { ...dusk, level: 0 });
        expect(positions().length).toBeLessThan(close.length);
        companion.root.visible = false;
        expect(at(9, dusk).size).toBe(0);
        const splash = at(16.6);
        expect(splash.has('Fish')).toBe(true);
        for (const matrix of splash.values()) {
            expect(matrix[14]).toBeLessThan(-7);
        }
    }
    finally {
        wildlife.dispose();
        companion.dispose();
        material.dispose();
    }
});

it('leaves a still trail to the rain lily and shelters under its leaves on low graphics', () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const { wildlife, at } = watch('Archipelago');
    const play = new SoloPlay(world);
    wildlife.reserve(world.objects);
    try {
        for (let i = 0; i < 375; i++) {
            play.advance(1 / 60, { ...idleInput, move: 1 });
        }
        const frame = play.advance(1 / 60, { ...idleInput, lookX: -Math.PI / 2 });
        const scene = { terrain: world.terrain, level: 0, reduced: true };
        function visit(tick: number, raining: boolean) {
            return at(0, { ...scene, frame: { ...frame, tick }, gardenRain: raining });
        }
        const clear = visit(400, false);
        expect(clear.has('Rabbit')).toBe(true);
        expect(clear.has('Paw prints')).toBe(true);
        expect(visit(800, false)).toEqual(clear);
        const sheltered = visit(900, true);
        expect(sheltered.get('Rabbit')?.[12]).toBeCloseTo(-9.5);
        expect(sheltered.get('Rabbit')).not.toEqual(clear.get('Rabbit'));
        expect(visit(1200, true)).toEqual(sheltered);
        const blocked = { ...frame, poses: frame.poses.map((pose) => pose.id === 'car' ? { ...pose, x: -9.5, z: -15.5 } : pose) };
        expect(at(0, { ...scene, frame: blocked, gardenRain: true }).has('Rabbit')).toBe(false);
        const removed = { ...frame, poses: frame.poses.filter((item) => item.id !== 'rain-bloom') };
        expect(at(0, { ...scene, frame: removed }).has('Paw prints')).toBe(false);
    }
    finally {
        wildlife.dispose();
    }
});

it('brakes with spread wings, then folds them on contact without an asset download', () => {
    const { at, wildlife } = watch('Highlands');
    try {
        at(3.45);
        const bird = wildlife.root.getObjectByName('Puffin')!;
        expect(bird.rotation.x).toBeLessThan(-.15);
        at(3.75);
        expect(bird.rotation.x).toBeGreaterThan(.1);
        at(5);
        expect(bird.rotation.x).toBeCloseTo(0);
        at(7, { reduced: true });
        expect(bird.rotation.x).toBeCloseTo(0);
    }
    finally {
        wildlife.dispose();
    }
});
