import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { AbilityDemo } from '../../../../../apps/fjordfall/src/abilities/ability-demo.ts';
import { travelParts } from '../../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { createTestCourse } from '../../../../../apps/fjordfall/src/play/create-test-course.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame
} from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { FjordScene } from '../../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import * as previewCanvas from '../../../../../apps/fjordfall/src/scene/preview-canvas.tsx';
import { motionPreview } from '../../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import type { WorldObject } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { LaunchPreview } from '../../../../../apps/fjordfall/src/world/release/launch-preview.tsx';
import { Studio } from '../../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../../apps/fjordfall/src/world/world-library.ts';
import {
    art,
    boot,
    models,
    world
} from './travel-fixture.ts';

function extent(creation: CreationMesh, frame: PlayFrame, aspect: number) {
    const camera = new THREE.PerspectiveCamera(58, aspect, .025, 300);
    const { x, y, z, pitch, yaw } = frame.camera;
    camera.position.set(x, y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const pose = frame.poses.find((p) => p.id === boot.id)!;
    creation.root.position.set(pose.x, pose.y, pose.z);
    creation.root.rotation.y = pose.yaw;
    creation.play({ pose, tick: frame.tick, reduced: false });
    creation.root.updateMatrixWorld(true);
    let largest = 0;
    let top = -Infinity, bottom = Infinity;
    creation.root.traverseVisible((mesh) => {
        if (mesh instanceof THREE.Mesh) {
            for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
                const vertex = mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).project(camera);
                top = Math.max(top, vertex.y);
                bottom = Math.min(bottom, vertex.y);
                largest = Math.max(largest, Math.abs(vertex.x), Math.abs(vertex.y));
            }
        }
    });
    return { largest, height: (top - bottom) / 2 };
}

it('frames a crooked boot in a phone viewport through each forward setting in the demo and chase camera', async () => {
    const aspect = 390 / 844;
    const bank = models(art);
    const material = new THREE.MeshLambertMaterial();
    for (const forward of [0, 1, 2, 3]) {
        const item = { ...boot, forward };
        const creation = new CreationMesh(item, material);
        try {
            await creation.travel!.load(bank, () => {});
            const demo = new AbilityDemo(world, item, 'Fly');
            const play = new SoloPlay(createTestCourse(world, item), item.id, { mode: 'workshop' });
            for (let i = 0; i < 12; i++) {
                const frame = play.advance(1 / 15, { ...idleInput, aspect, lift: 1 });
                expect(extent(creation, frame, aspect).largest).toBeLessThan(1);
                expect(extent(creation, demo.advance(.1, aspect), aspect).largest).toBeLessThan(1);
            }
        }
        finally {
            creation.dispose();
        }
    }
    material.dispose();
});

it('keeps even a half-scale single block outside first-person hiding range in the preview', () => {
    const sketch = { ...world.sketch, depth: 1, overrides: { 4000: 2 } };
    const demo = new AbilityDemo(world, { ...boot, sketch, scale: .5 }, 'Drive');
    const frame = demo.advance(0, 2);
    const pose = frame.poses.find((p) => p.id === boot.id)!;
    expect(Math.hypot(frame.camera.x - pose.x, frame.camera.z - pose.z)).toBeGreaterThan(.2);
});

function launchFrames(item: WorldObject, kind: 'Vehicle' | 'Bird', aspect: number) {
    const nextId = () => 'frame';
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => {
            throw Error('Unexpected preview storage');
        }
    });
    const studio = new Studio({ library, nextId });
    const trial = { item, kind, world: { ...world, objects: [item] }, destination: world, surface: 'Land' as const };
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    const canvas = vi.spyOn(previewCanvas, 'PreviewCanvas').mockImplementation(() => createElement('canvas'));
    const scene = FjordScene.prototype;
    vi.spyOn(scene, 'aspect', 'get').mockReturnValue(aspect);
    vi.spyOn(scene, 'show').mockImplementation(() => {});
    const frames: PlayFrame[] = [];
    vi.spyOn(scene, 'play').mockImplementation((frame) => {
        frames.push(frame);
    });
    try {
        renderToStaticMarkup(createElement(LaunchPreview, { trial, studio }));
        const draw = canvas.mock.lastCall![0].start(scene);
        draw(0);
        for (let i = 0; i < 12; i++) {
            draw(5 / 60);
        }
        return frames;
    }
    finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
}

it.each(
    [
        ['Drive', 'demo'],
        ['Drive', 'placement'],
        ['Fly', 'demo'],
        ['Fly', 'placement']
    ] as const
)('keeps a one-pixel drawing readable through Bob in the %s %s', async (ability, preview) => {
    const aspect = 1.5;
    const material = new THREE.MeshLambertMaterial();
    for (const depth of [1, 6]) {
        const grid = world.sketch.grid.map((_, i) => Number(i === 2000));
        const item: WorldObject = {
            ...boot,
            scale: 1,
            sketch: { ...world.sketch, grid, depth },
            travelDesign: ability === 'Fly' ? { version: 1, wings: travelParts.wings } : { version: 1, wheels: travelParts.wheels }
        };
        const bob = motionPreview(item, 'Bob').world.objects[0];
        const creation = new CreationMesh(bob, material);
        try {
            await creation.travel!.load(models(art), () => {});
            const demo = new AbilityDemo(world, bob, ability);
            const frames = preview === 'demo'
                ? Array.from({ length: 13 }, (_, i) => demo.advance(i ? 5 / 60 : 0, aspect))
                : launchFrames(bob, ability === 'Fly' ? 'Bird' : 'Vehicle', aspect);
            expect(frames[6].tick).toBe(30);
            for (const frame of frames) {
                const { largest, height } = extent(creation, frame, aspect);
                expect(largest).toBeLessThan(1);
                expect(height).toBeGreaterThan(.1);
            }
        }
        finally {
            creation.dispose();
        }
    }
    material.dispose();
});

it('keeps turning wings visible while the whole drawing spins', () => {
    const sketch = { ...world.sketch, depth: 1, grid: world.sketch.grid.map((_, i) => Number(i < 64)) };
    const item = { ...boot, sketch, scale: 1 };
    const spin = motionPreview(item, 'Spin').world.objects[0];
    const demo = new AbilityDemo(world, spin, 'Fly');
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(spin, material);
    try {
        for (let i = 0; i < 60; i++) {
            const frame = demo.advance(1 / 60, 2);
            expect(extent(creation, frame, 2).largest).toBeLessThan(1);
        }
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('turns a rehearsal left or right on request without changing the original', () => {
    const before = structuredClone(boot);
    function tryTurn(turn: number) {
        const demo = new AbilityDemo(world, boot, 'Drive');
        const control = { ...idleInput, move: 1, turn };
        let frame = demo.advance(.1, 1, control);
        for (let i = 0; i < 10; i++) {
            frame = demo.advance(.1, 1, control);
        }
        return frame.poses.find((p) => p.id === boot.id)!;
    }
    expect(Math.abs(tryTurn(1).x - tryTurn(-1).x)).toBeGreaterThan(.25);
    expect(boot).toEqual(before);
});
