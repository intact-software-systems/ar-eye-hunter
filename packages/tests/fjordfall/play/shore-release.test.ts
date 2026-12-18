import {
    MeshLambertMaterial,
    PerspectiveCamera,
    Vector3
} from 'three';
import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createSketch, type Sketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    idleInput,
    SoloPlay,
    type PlayFrame
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { releaseSites } from '../../../../apps/fjordfall/src/swimming/prepare-island.ts';
import { swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const base = { ...createWorld('bay'), terrain: swimStarter('Archipelago') };

function drawFish() {
    const sketch = createSketch();
    const points = [
        [14, 32],
        [18, 27],
        [26, 24],
        [35, 24],
        [42, 28],
        [49, 23],
        [49, 40],
        [42, 35],
        [33, 40],
        [23, 39],
        [17, 36],
        [14, 32]
    ].map(([x, y]) => y * 64 + x);
    const outline = computeStroke(sketch.grid, { points, tool: 'Pencil', ink: 2 });
    const grid = computeStroke(outline, { points: [32 * 64 + 32], tool: 'Fill', ink: 2 });
    return { ...sketch, grid };
}

function swimmer(sketch: Sketch): WorldObject {
    const item = { ...createObject(base, 'fish', { x: 0, z: 0 }), sketch, solid: false, speed: 2 };
    return {
        ...item,
        ...releaseSites(base, item)[0].water,
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    };
}

function projectedExtent(frame: PlayFrame, mesh: CreationMesh, camera: PerspectiveCamera) {
    const { x, y, z, pitch, yaw } = frame.camera;
    camera.position.set(x, y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const pose = frame.poses[0];
    mesh.root.position.set(pose.x, pose.y, pose.z);
    mesh.root.rotation.set(pose.rx, pose.yaw, pose.rz, 'YXZ');
    mesh.play({ pose, tick: frame.tick, reduced: false });
    mesh.root.updateMatrixWorld(true);
    const vertex = new Vector3();
    let extent = 0;
    for (const { surface } of mesh.pieces) {
        for (let i = 0; i < surface.mesh.geometry.getAttribute('position').count; i++) {
            surface.mesh.getVertexPosition(i, vertex).applyMatrix4(surface.mesh.matrixWorld).project(camera);
            extent = Math.max(extent, Math.abs(vertex.x), Math.abs(vertex.y), Math.abs(vertex.z));
        }
    }
    return extent;
}

const trout = swimmer(createTrout());
const world = { ...base, objects: [trout] };

for (const [name, fish] of [['trout', trout], ['drawing', swimmer(drawFish())]] as const) {
    for (const [width, height] of [[390, 844], [1366, 768]]) {
        it('keeps the animated ' + name + ' in view from shore at ' + width + 'px for three seconds', () => {
            const scene = { ...base, objects: [fish] };
            const play = new SoloPlay(scene);
            const ordinary = new SoloPlay(scene);
            const aspect = width / height;
            const camera = new PerspectiveCamera(verticalFovDegrees, aspect, nearClip, 300);
            const material = new MeshLambertMaterial();
            const mesh = new CreationMesh(fish, material);
            play.startAtCreation(fish.id, aspect);
            try {
                for (let tick = 0; tick <= 180; tick++) {
                    const seconds = tick ? 1 / 60 : 0;
                    const frame = play.advance(seconds, { ...idleInput, aspect });
                    const saved = ordinary.advance(seconds, { ...idleInput, aspect });
                    expect(frame.poses).toEqual(saved.poses);
                    const { x, y, z } = saved.camera;
                    expect(frame.camera).toMatchObject({ x, y, z });
                    expect(saved.camera.yaw).toBe(0);
                    const extent = projectedExtent(frame, mesh, camera);
                    expect(extent, 'tick ' + tick).toBeGreaterThan(0);
                    expect(extent, 'tick ' + tick).toBeLessThanOrEqual(1);
                }
            }
            finally {
                mesh.dispose();
                material.dispose();
            }
        });
    }
}

function release() {
    const play = new SoloPlay(world);
    play.startAtCreation(trout.id);
    return play;
}

function advance(play: SoloPlay, ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
        play.advance(1 / 60, idleInput);
    }
    return play.walkingView()!;
}

it('holds the final walking heading even when a slow frame spans the three-second limit', () => {
    const play = release();
    const stop = advance(play, 180);
    expect(stop.yaw).toBeGreaterThan(.3);
    expect(advance(play, 120)).toEqual(stop);
    const slow = release();
    advance(slow, 178);
    expect(slow.advance(5 / 60, idleInput).camera).toMatchObject({ yaw: stop.yaw, pitch: stop.pitch });
});

it('keeps the current walking direction after input, even between ticks', () => {
    for (
        const action of [
            { move: 1 },
            { strafe: 1 },
            { turn: 1 },
            { lift: 1 },
            { camera: true },
            { interact: true },
            { honk: true },
            { lights: true },
            { lookX: .2 },
            { lookY: .2 }
        ]
    ) {
        const play = release();
        const before = advance(play, 60);
        expect(before.yaw).toBeGreaterThan(.1);
        play.advance(0, { ...idleInput, ...action });
        const after = advance(play, 60);
        expect(after.yaw).toBeCloseTo(before.yaw - (action.lookX ?? 0));
        expect(after.pitch).toBeCloseTo(before.pitch - (action.lookY ?? 0));
        expect(after.thirdPerson).toBe(!!action.camera);
    }
});

it('honours a look before the first tick and never adopts the swimmer after another view', () => {
    const early = release();
    early.advance(0, { ...idleInput, lookX: .4 });
    expect(advance(early, 60).yaw).toBeCloseTo(-.4);
    for (const view of ['Fly', { mode: 'Follow', id: trout.id }, { mode: 'Become', id: trout.id }] as const) {
        const play = release();
        const shore = advance(play, 60);
        expect(shore.yaw).toBeGreaterThan(.1);
        play.advance(0, idleInput, view);
        expect(advance(play, 60)).toEqual(shore);
    }
});

it('restores the player view without restarting the release', () => {
    const play = release();
    const view = { ...advance(play, 20), yaw: -1, pitch: .2 };
    play.restoreWalk(view);
    expect(advance(play, 90)).toMatchObject({ yaw: -1, pitch: .2 });
});

it('turns toward the released copy and backs away along the same heading', () => {
    const copy = { ...trout, ...releaseSites(world, trout, trout)[0].water, id: 'second' };
    const play = new SoloPlay({ ...world, objects: [trout, copy] });
    play.startAtCreation(copy.id);
    const shore = advance(play, 75);
    const frame = play.advance(0, idleInput);
    const pose = frame.poses.find((item) => item.id === copy.id)!;
    const dx = pose.x - shore.x, dz = pose.z - shore.z;
    const distance = Math.hypot(dx, dz);
    expect(frame.camera.yaw).toBeCloseTo(shore.yaw);
    expect(-Math.sin(shore.yaw)).toBeCloseTo(dx / distance);
    expect(-Math.cos(shore.yaw)).toBeCloseTo(dz / distance);
    const walking = play.advance(1 / 60, { ...idleInput, move: -1 }).camera;
    expect(Math.hypot(pose.x - walking.x, pose.z - walking.z)).toBeCloseTo(distance + 4 / 60);
    expect(advance(play, 60).yaw).toBeCloseTo(shore.yaw);
});
