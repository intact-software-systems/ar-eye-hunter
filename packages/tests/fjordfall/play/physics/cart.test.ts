import * as THREE from 'three';
import { expect, it } from 'vitest';

import { setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { travelParts } from '../../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { starter } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createTestCourse } from '../../../../../apps/fjordfall/src/play/create-test-course.ts';
import {
    idleInput,
    SoloPlay,
    type PlayInput
} from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('cart');
const vehicle = setAbility(
    {
        ...createObject(world, 'boot', { x: 0, z: 0 }),
        sketch: { ...starter([' RR', ' RR', ' RRY', ' NNN']), depth: 6 }
    },
    'Drive',
    true
);
function rig(springs: 'Firm' | 'Soft') {
    return { ...vehicle, travelDesign: { version: 1, wheels: { ...travelParts.wheels, springs } } } as const;
}
function drive(play: SoloPlay, input: Partial<PlayInput> = {}) {
    return play.advance(1 / 60, { ...idleInput, ...input });
}

it.each(['Firm', 'Soft'] as const)('drives the same single-wheel bump with %s springs and explains the result', (springs) => {
    const item = rig(springs);
    const course = createTestCourse(world, item);
    const play = new SoloPlay(course, item.id, { mode: 'workshop', test: 'Cart' });
    const messages = new Set<string>();
    let roll = 0;
    for (let i = 0; i < 180; i++) {
        const frame = drive(play, { move: 1 });
        const pose = frame.poses[0];
        expect(frame.occupied).toBe(item.id);
        expect(pose.travel?.cart).toBeDefined();
        roll = Math.max(roll, Math.abs(pose.travel!.cart!.roll));
        messages.add(frame.message);
    }
    const final = drive(play).poses[0];
    expect(final.z).toBeLessThan(-3);
    expect(roll).toBeGreaterThan(.04);
    expect(final.travel!.cart!.tipped).toBe(springs === 'Firm');
    expect([...messages].join(' ')).toContain(springs === 'Firm' ? 'Right wheel' : 'Soft springs');
    expect(validateWorld({ ...world, objects: [item] })).toEqual([]);
    expect(new SoloPlay(course, item.id, { mode: 'workshop', test: 'Cart' }).advance(1 / 60, idleInput).poses[0].travel!.cart!.tipped).toBe(false);
});

it('steers an attached miniature on accepted turns in normal solo play and stops the trailer before a wall in reverse', () => {
    const item = rig('Firm');
    const wall = { ...vehicle, id: 'wall', z: 4, sketch: { ...starter(['NNNNNN', 'NNNNNN', 'NNNNNN']), depth: 1 } };
    const play = new SoloPlay({ ...world, objects: [item, wall] });
    play.startAtCreation(item.id);
    for (let i = 0; i < 120; i++) {
        drive(play, { move: -1 });
    }
    const pose = drive(play).poses[0];
    expect(pose.z).toBeGreaterThan(.1);
    expect(pose.z).toBeLessThan(2);
    for (let i = 0; i < 90; i++) {
        drive(play, { move: 1 });
    }
    for (let i = 0; i < 18; i++) {
        drive(play, { move: 1, turn: 1 });
    }
    const turn = drive(play).poses[0];
    expect(Math.abs(turn.travel!.cart!.yaw)).toBeGreaterThan(.05);
    const paint = new THREE.MeshLambertMaterial();
    const body = new CreationMesh(item, paint);
    try {
        body.play({ pose: turn, tick: 210, reduced: false });
        expect(body.root.getObjectByName('Trailer hitch')?.visible).toBe(true);
        expect(body.root.getObjectByName('Cart load')?.visible).toBe(true);
    }
    finally {
        body.dispose();
        paint.dispose();
    }
});

it('anchors the hitch to even a one-block drawing', () => {
    const item = { ...rig('Soft'), sketch: { ...starter(['R']), depth: 1 } };
    const play = new SoloPlay({ ...world, objects: [item] });
    play.startAtCreation(item.id);
    const paint = new THREE.MeshLambertMaterial();
    const body = new CreationMesh(item, paint);
    try {
        body.play({ pose: drive(play).poses[0], tick: 1, reduced: false });
        const hitch = body.root.getObjectByName('Trailer hitch')!;
        expect(body.drawingBounds().containsPoint(hitch.getWorldPosition(new THREE.Vector3()))).toBe(true);
    }
    finally {
        body.dispose();
        paint.dispose();
    }
});

it('can ease over the same plank at low speed even with firm springs', () => {
    const item = rig('Firm');
    const play = new SoloPlay(createTestCourse(world, item), item.id, { mode: 'workshop', test: 'Cart' });
    let bump = false;
    let z = Infinity;
    for (let i = 0; i < 500 && z > 0; i++) {
        const pose = drive(play, { move: .16 }).poses[0];
        const cart = pose.travel!.cart!;
        if (cart.right > cart.left) {
            bump = true;
        }
        expect(cart.tipped).toBe(false);
        z = pose.z;
    }
    expect(bump).toBe(true);
    expect(z).toBeLessThanOrEqual(0);
});
