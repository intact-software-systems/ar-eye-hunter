import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { checkPartContacts } from '../../../../apps/fjordfall/src/drawing/sculpt/check-part-contacts.ts';
import { spaceGuide } from '../../../../apps/fjordfall/src/drawing/sculpt/space/space-guide.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { turnPivot } from '../../../../apps/fjordfall/src/parts/assembly/attachment-pivot.ts';
import { assemble } from '../../../../apps/fjordfall/src/parts/assembly/invention.ts';
import { turnPose } from '../../../../apps/fjordfall/src/parts/follow-turns.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { focusTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { hasSoloDesign } from '../../../../apps/fjordfall/src/world/solo-design.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('cove');
const tail = {
    ...createPart({ id: 'tail', name: 'Tail', light: '#ffee00', blocks: [2, 3, 4] }),
    pivot: 2,
    ability: 'Follow turns'
} as const;
const rider: WorldObject = {
    ...createObject(world, 'bus', { x: 0, z: 8 }),
    sketch: { ...world.sketch, depth: 1, grid: world.sketch.grid.map((_, i) => Number(i < 5)) },
    parts: [tail],
    camera: { block: 4, yaw: 0, pitch: 0 },
    abilities: { ...defaults, enabled: ['Drive'] }
};
const route = { ...world, objects: [rider] };
const ahead = { ...idleInput, move: 1 };

it('keeps the joint solo and rejects powered, tilted or whole-body followers', () => {
    expect(validateWorld(route)).toEqual([]);
    expect(hasSoloDesign(route)).toBe(true);
    for (
        const part of [
            { ...tail, clip: createClip('Spin', 'y', 1) },
            { ...tail, axis: 'z' as const },
            { ...tail, whole: true as const, blocks: [] }
        ]
    ) {
        expect(validateWorld({ ...world, objects: [{ ...rider, parts: [part] }] })).not.toEqual([]);
    }
    const room = new SoloPlay(route).advanceRoom(1 / 60, new Map([['guest', idleInput]]));
    expect(room.get('guest')?.poses[0]).not.toHaveProperty('turnDegrees');
});

it('lags accepted turns in both directions, stays bounded and settles on a straight road', () => {
    const play = new SoloPlay(route, rider.id, { mode: 'workshop' });
    const blocked = play.advance(1 / 60, { ...idleInput, turn: 1 }).poses[0];
    expect(blocked.turnDegrees).toBe(0);
    function turnFor(turn: number, ticks: number) {
        const input = { ...ahead, turn };
        let angle = 0;
        for (let i = 0; i < ticks; i++) {
            angle = play.advance(1 / 60, input).poses[0].turnDegrees!;
            expect(Math.abs(angle)).toBeLessThanOrEqual(30);
        }
        return angle;
    }
    const start = turnFor(1, 1);
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(15);
    expect(turnFor(1, 45)).toBeCloseTo(30, 1);
    expect(turnFor(-1, 45)).toBeCloseTo(-30, 1);
    expect(turnFor(0, 45)).toBe(0);
});

it('turns the mesh and mounted camera together without moving the hinge, contact or ride', () => {
    const play = new SoloPlay(route, rider.id, { mode: 'camera' });
    const plain = new SoloPlay({ ...world, objects: [{ ...rider, parts: [] }] }, rider.id, { mode: 'camera' });
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(rider, material);
    try {
        const piece = mesh.pieces.find(({ part }) => part?.id === tail.id)!;
        const input = { ...ahead, turn: -1 };
        for (let i = 0; i < 20; i++) {
            const frame = play.advance(1 / 60, input);
            const pose = frame.poses[0];
            const control = plain.advance(1 / 60, input).poses[0];
            expect(pose).toMatchObject(control);
            mesh.root.position.set(pose.x, pose.y, pose.z);
            mesh.root.rotation.y = pose.yaw;
            mesh.play({ pose, tick: frame.tick, reduced: false });
            expect(mesh.computeContactPoint(new THREE.Vector3())).toEqual(mesh.root.position);
            expect(piece.surface.mesh.position).toEqual(piece.pivot);
            const worldAngle = piece.surface.mesh.getWorldQuaternion(new THREE.Quaternion());
            expect(frame.camera.yaw).toBeCloseTo(new THREE.Euler().setFromQuaternion(worldAngle).y);
            expect(piece.surface.mesh.rotation.y).toBeLessThan(0);
        }
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it('never treats the swinging tail as fixed support for a new or existing attachment', () => {
    expect.soft(assemble({ base: rider, donor: rider, id: 'flag', divisor: 4, side: 'Right' })).toMatch(/moving/);
    expect.soft(spaceGuide({ item: rider, block: 4, axis: 'Up' })).toMatch(/moving/);
    const cells = new Uint8Array([1, 1, 1, 1, 1]);
    const seat = createPart({ id: 'seat', name: 'Seat', light: '#ffffff', blocks: [1] });
    const next = cells.slice();
    next[0] = 0;
    expect.soft(checkPartContacts({ parts: [tail, seat], cells, next, blocked: new Set() })).toMatch(/Seat/);
});

it('trails a Rescue scout outside the quest roster once per accepted turn', () => {
    const course = createAdventure({ world, source: rider, power: 'Drive', adventure: 'Rescue' }).right!;
    const play = new SoloPlay(course);
    play.startAtCreation('ride');
    const scout = play.setCompanion({ home: rider, here: false, travelling: true, movement: 'Fly' })!;
    const input = { ...ahead, turn: 1 };
    function advance() {
        return play.advance(1 / 60, input).poses.find((pose) => pose.id === scout.id)!;
    }
    const first = advance();
    const second = advance();
    expect(second.yaw).not.toBe(first.yaw);
    expect(Math.abs(second.turnDegrees!)).toBeGreaterThan(0);
    expect(Math.abs(second.turnDegrees! - first.turnDegrees!)).toBeLessThanOrEqual(7.2);
    expect(course.objects.some((item) => item.id === scout.id)).toBe(false);
});

it('requires a fixed hinge for long tails, keeping preview and save attached at both turn limits', () => {
    const blocks = Array.from({ length: 8 }, (_, i) => i + 2);
    const selection = createPart({ id: 'tail', name: 'Tail', light: '#ffee00', blocks });
    const sketch = { ...rider.sketch, grid: rider.sketch.grid.map((_, i) => Number(i < 10)) };
    const model = { ...rider, sketch, parts: [selection] };
    const loose = { ...model, parts: [{ ...selection, ability: 'Follow turns' as const }] };
    expect(validateWorld({ ...world, objects: [loose] }).join()).toMatch(/fixed/i);
    const pivot = turnPivot(model, selection);
    expect(pivot).toBe(2);
    const tool = { ...focusTool(model.id, selection), turnPreview: { pivot } };
    const saved = { ...model, parts: [{ ...selection, pivot: pivot!, ability: 'Follow turns' as const }] };
    expect(validateWorld({ ...world, objects: [saved] })).toEqual([]);
    const material = new THREE.MeshLambertMaterial();
    const preview = new CreationMesh(model, material, tool);
    const placed = new CreationMesh(saved, material);
    try {
        for (const angle of [-30, 30]) {
            preview.build({ ...tool, pose: turnPose(angle) });
            placed.play({
                pose: { ...new SoloPlay({ ...world, objects: [saved] }).advance(0, idleInput).poses[0], turnDegrees: angle },
                tick: 0,
                reduced: false
            });
            for (const mesh of [preview, placed]) {
                mesh.root.updateMatrixWorld(true);
                const moving = mesh.pieces.find((piece) => piece.part)!.surface.mesh;
                const fixed = mesh.pieces.find((piece) => !piece.part)!.surface.mesh;
                const body = new THREE.Box3().setFromObject(fixed, true).applyMatrix4(moving.matrixWorld.clone().invert());
                moving.geometry.computeBoundingBox();
                expect(body.intersectsBox(moving.geometry.boundingBox!)).toBe(true);
            }
        }
    }
    finally {
        preview.dispose();
        placed.dispose();
        material.dispose();
    }
});

it('preserves a chosen attached hinge and declines floating or split selections', () => {
    const piece = { ...tail, blocks: [1, 2, 3], pivot: 3 };
    expect(turnPivot({ ...rider, parts: [piece] }, piece)).toBe(3);
    const split = { ...piece, blocks: [1, 3] };
    expect(turnPivot({ ...rider, parts: [split] }, split)).toBeUndefined();
    const body = { ...piece, id: 'body', blocks: [0, 1], pivot: 1 };
    expect(turnPivot({ ...rider, parts: [body, tail] }, tail)).toBeUndefined();
});

it('lets a soft ear swing past rest after the rider straightens while a firm ear settles sooner', () => {
    function trail(stiffness: 'Soft' | 'Firm') {
        const item = { ...rider, parts: [{ ...tail, stiffness }] };
        const world = { ...route, objects: [item] };
        expect(validateWorld(world)).toEqual([]);
        const play = new SoloPlay(world, rider.id, { mode: 'workshop' });
        const mesh = new CreationMesh(item, new THREE.MeshLambertMaterial());
        const ear = mesh.pieces.find(({ part }) => part?.id === tail.id)!;
        const rotations = [];
        for (let tick = 0; tick < 210; tick++) {
            const frame = play.advance(1 / 60, { ...ahead, turn: tick < 28 ? 1 : 0 });
            mesh.play({ pose: frame.poses[0], tick: frame.tick, reduced: false });
            rotations.push(ear.surface.mesh.rotation.y);
            expect(ear.surface.mesh.position).toEqual(ear.pivot);
        }
        mesh.dispose();
        return rotations;
    }
    const soft = trail('Soft');
    const firm = trail('Firm');
    expect(Math.min(...soft)).toBeLessThan(-.02);
    expect(Math.abs(soft[4])).toBeLessThan(Math.abs(firm[4]));
    expect(soft.slice(60, 90).some((a) => a !== 0)).toBe(true);
    expect(firm.slice(90).every((a) => a === 0)).toBe(true);
    expect(soft.slice(180).every((a) => a === 0)).toBe(true);
});

it('keeps a camera mounted on the spring and blocks spring metadata on recorded motion', () => {
    const joint = { ...tail, stiffness: 'Firm' as const };
    const animation = { ...joint, ability: 'Automatic' as const, clip: createClip('Swing', 'y', 3) };
    const item = { ...rider, parts: [joint] };
    expect(validateWorld({ ...world, objects: [{ ...item, parts: [animation] }] })).not.toEqual([]);
    const play = new SoloPlay({ ...world, objects: [item] }, rider.id, { mode: 'camera' });
    const mesh = new CreationMesh(item, new THREE.MeshLambertMaterial());
    const ear = mesh.pieces.find(({ part }) => part?.id === tail.id)!;
    for (const reduced of [false, true]) {
        const frame = play.advance(.1, { ...ahead, turn: 1 });
        const pose = frame.poses[0];
        mesh.root.rotation.y = pose.yaw;
        mesh.play({ pose, tick: frame.tick, reduced });
        const orientation = ear.surface.mesh.getWorldQuaternion(new THREE.Quaternion());
        expect(frame.camera.yaw).toBeCloseTo(new THREE.Euler().setFromQuaternion(orientation).y);
    }
    mesh.dispose();
});
