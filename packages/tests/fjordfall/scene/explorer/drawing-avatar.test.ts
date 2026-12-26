import * as THREE from 'three';
import { expect, it, vi } from 'vitest';

import { extrude } from '../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { explorerGestures } from '../../../../../apps/fjordfall/src/play/explorer-gesture.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { DrawingAvatar } from '../../../../../apps/fjordfall/src/scene/explorer/drawing-avatar.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { boot } from '../travel/travel-fixture.ts';

const material = new THREE.MeshLambertMaterial({ map: new THREE.Texture() });
const plain = { ...boot, travelDesign: undefined };
const idle = { walking: false, reduced: false };

function bounds(avatar: DrawingAvatar) {
    return new THREE.Box3().setFromObject(avatar);
}

it('fits the actual asymmetric, painted 3D drawing at the feet facing the walking direction', () => {
    for (const forward of [0, 1, 2, 3]) {
        const item = { ...plain, forward, scale: 4 };
        const before = structuredClone(item);
        const avatar = new DrawingAvatar(item, material);
        avatar.pose(0, idle);
        const box = bounds(avatar);
        const size = box.getSize(new THREE.Vector3());
        expect(box.min.y).toBeCloseTo(0);
        expect(Math.max(size.x, size.z)).toBeCloseTo(1.65);
        expect(size.y / Math.max(size.x, size.z)).toBeCloseTo(10 / 17);
        const nose = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), forward * Math.PI / 2);
        const piece = avatar.creation.pieces[0].surface.mesh;
        expect(nose.transformDirection(piece.matrixWorld).z).toBeCloseTo(-1);
        expect(piece.material.map).toBe(material.map);
        expect(piece.material).not.toBe(material);
        expect(item).toEqual(before);
        avatar.dispose();
    }
});

it('moves and expresses all three gestures without moving the participant or accumulating drift', () => {
    const avatar = new DrawingAvatar(plain, material);
    avatar.position.set(0, 2, 0);
    avatar.rotation.y = .4;
    const rest = bounds(avatar);
    avatar.pose(.21, { ...idle, walking: true });
    expect(bounds(avatar).min.y).toBeGreaterThan(2);
    for (const name of explorerGestures) {
        const pose = { ...idle, gesture: { name, progress: .5 } };
        avatar.pose(1, pose);
        const expressed = bounds(avatar);
        if (name === 'Celebrate') {
            expect(expressed.min.y).toBeGreaterThan(2.15);
        }
        if (name === 'Crouch') {
            expect(expressed.max.y).toBeLessThan(rest.max.y - .1);
        }
        if (name === 'Wave') {
            expect(expressed.getCenter(new THREE.Vector3()).x).not.toBeCloseTo(0);
        }
        avatar.pose(1, pose);
        expect(bounds(avatar)).toEqual(expressed);
        avatar.pose(0, idle);
        expect(bounds(avatar)).toEqual(rest);
    }
    expect(avatar.position.y).toBe(2);
    expect(avatar.rotation.y).toBe(.4);
    avatar.dispose();
});

it('keeps the travel kit and gestures steady with reduced motion, disposing only its own resources', () => {
    const avatar = new DrawingAvatar(boot, material);
    const surface = avatar.creation.pieces[0].surface.mesh;
    const released: string[] = [];
    const releaseTexture = () => released.push('shared texture');
    surface.geometry.addEventListener('dispose', () => released.push('avatar geometry'));
    material.map!.addEventListener('dispose', releaseTexture);
    const still = { walking: true, reduced: true };
    avatar.pose(.5, { ...still, gesture: { name: 'Wave', progress: .2 } });
    const start = bounds(avatar);
    avatar.pose(2, { ...still, gesture: { name: 'Wave', progress: .8 } });
    expect(bounds(avatar)).toEqual(start);
    expect(avatar.creation.travel).toBeDefined();
    avatar.dispose();
    material.map!.removeEventListener('dispose', releaseTexture);
    expect(released).toEqual(['avatar geometry']);
});

it('walks on the drawing’s own jointed legs without lifting both boots', () => {
    const avatar = new DrawingAvatar({ ...boot, travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0xff1100 } } }, material);
    const options = { walking: true, reduced: false };
    avatar.pose(0, { ...options, metres: 0 });
    const legs = avatar.creation.travel!.root.children.find((part) => part instanceof THREE.InstancedMesh)!;
    const rest = legs.instanceMatrix.array.slice();
    avatar.pose(.18, { ...options, metres: .25 });
    expect(legs.instanceMatrix.array).not.toEqual(rest);
    expect(bounds(avatar).min.y).toBeCloseTo(0);
    avatar.dispose();
});

it('keeps even a single stroke above the water throughout a bob', () => {
    const grid = plain.sketch.grid.map((_, i) => Number(i < 64));
    const avatar = new DrawingAvatar({ ...plain, sketch: { ...plain.sketch, grid } }, material);
    const context = {
        swimming: true,
        diving: false,
        running: false,
        airborne: false,
        riding: false,
        climbing: false,
        snow: false,
        carrying: false,
        look: 0,
        breeze: 0
    };
    for (let i = 0; i < 30; i++) {
        avatar.pose(i / 15, { ...idle, context });
        expect(bounds(avatar).max.y).toBeGreaterThan(0);
        expect(bounds(avatar).min.y).toBeLessThan(0);
    }
    avatar.dispose();
});

it.each([390, 360, 320])('keeps a full-depth avatar in view through a wave at %i px', (width) => {
    const item = { ...plain, sketch: extrude(Array(6).fill('5'.repeat(6)), 6) };
    const play = new SoloPlay(createWorld('bay'));
    play.advance(1 / 60, idleInput);
    expect(play.become(item)).toBe(true);
    const frame = play.advance(1 / 60, idleInput);
    const view = frame.camera;
    const camera = new THREE.PerspectiveCamera(verticalFovDegrees, width / 844, .025, 400);
    camera.position.set(view.x, view.y, view.z);
    camera.rotation.set(view.pitch, view.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const player = frame.players[0];
    const avatar = new DrawingAvatar(item, material);
    avatar.rotation.y = player.yaw;
    avatar.position.set(player.x, player.y, player.z);
    avatar.fit(camera.aspect);
    const piece = avatar.creation.pieces[0].surface.mesh;
    const point = new THREE.Vector3();
    for (const progress of [0, .3125, ...Array.from({ length: 90 }, (_, i) => (i + 1) / 90)]) {
        avatar.pose(1, { ...idle, gesture: { name: 'Wave', progress } });
        avatar.updateMatrixWorld();
        let edge = 0;
        for (let i = 0; i < piece.geometry.attributes.position.count; i++) {
            piece.getVertexPosition(i, point).applyMatrix4(piece.matrixWorld).project(camera);
            edge = Math.max(edge, Math.abs(point.x), Math.abs(point.y));
        }
        expect(edge, 'wave progress ' + progress).toBeLessThanOrEqual(1);
    }
    avatar.dispose();
});

it('converts walking metres using the displayed size and restores full scale in landscape', () => {
    const avatar = new DrawingAvatar(boot, material);
    const travel = vi.spyOn(avatar.creation.travel!, 'pose');
    avatar.fit(.3);
    expect(avatar.scale.x).toBeLessThan(1);
    avatar.pose(0, { ...idle, metres: .4 });
    const localMetres = travel.mock.calls[0][0].travel!.metres;
    expect(localMetres * avatar.creation.root.getWorldScale(new THREE.Vector3()).x).toBeCloseTo(.4);
    avatar.fit(16 / 9);
    expect(avatar.scale.x).toBe(1);
    avatar.dispose();
});
