import { MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { designSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const fish: WorldObject = {
    ...createObject(createWorld('bay'), 'fish', { x: 0, z: 0 }),
    sketch: createTrout(),
    speed: 3,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
};
const model = designSwimmer(fish, { flip: false, rounded: false, eye: true, tail: true, fin: true });
const pose = {
    id: 'fish',
    x: 0,
    y: -2,
    z: 0,
    yaw: 0,
    rx: 0,
    rz: 0,
    lit: false,
    animations: model.parts!.filter((p) => p.clip).map((p) => ({ id: p.id, start: 0 }))
};

function sample(speed: number, yawRate: number, interval = 1) {
    const mesh = new CreationMesh(model, new MeshLambertMaterial());
    for (let tick = 0; tick <= 30; tick += interval) {
        mesh.play({ pose: { ...pose, x: -speed * tick / 60, yaw: yawRate * tick / 60 }, tick, reduced: false });
    }
    const fin = mesh.pieces.find((piece) => piece.part?.name === 'Dorsal fin')!.surface.mesh;
    const vertices = fin.geometry.getAttribute('position');
    let tip = 0;
    for (let i = 1; i < vertices.count; i++) {
        if (vertices.getY(i) > vertices.getY(tip)) {
            tip = i;
        }
    }
    const offset = fin.getVertexPosition(tip, new Vector3()).z - vertices.getZ(tip);
    const [sine, cosine] = fin.morphTargetInfluences!;
    mesh.dispose();
    return { offset, sine, cosine };
}

it('deflects the dorsal fin in opposite directions when the swimmer turns', () => {
    const straight = sample(2, 0).offset;
    const left = sample(2, 2).offset - straight;
    const right = sample(2, -2).offset - straight;
    expect(Math.abs(left)).toBeGreaterThan(.03);
    expect(left).toBeCloseTo(-right);
});

it('changes propulsion with measured travel and agrees across render rates', () => {
    const idle = sample(0, 0);
    const fast = sample(3, 0);
    expect(Math.hypot(fast.sine, fast.cosine)).toBeGreaterThan(Math.hypot(idle.sine, idle.cosine) + .2);
    const slowerFrames = sample(3, 0, 3);
    expect(slowerFrames.sine).toBeCloseTo(fast.sine, 5);
    expect(slowerFrames.cosine).toBeCloseTo(fast.cosine, 5);
});

it('stops automatic swimming clips as well as body waves under reduced motion', () => {
    const mesh = new CreationMesh(model, new MeshLambertMaterial());
    const tail = mesh.pieces.find((piece) => piece.part?.name === 'Tail')!.surface.mesh;
    mesh.play({ pose, tick: 15, reduced: false });
    expect(tail.rotation.y).not.toBe(0);
    mesh.play({ pose, tick: 15, reduced: true });
    expect(tail.rotation.y).toBe(0);
    expect(tail.morphTargetInfluences!.every((w) => w === 0)).toBe(true);
    mesh.dispose();
});

it('keeps paused frames identical and drops the previous turn after restarts and edits', () => {
    const mesh = new CreationMesh(model, new MeshLambertMaterial());
    const weights = () => mesh.pieces[0].surface.mesh.morphTargetInfluences!.slice();
    mesh.play({ pose, tick: 0, reduced: false });
    const initial = weights();
    const turning = { ...pose, x: -.5, yaw: .25 };
    mesh.play({ pose: turning, tick: 10, reduced: false });
    const moving = weights();
    expect(moving[2]).toBeGreaterThan(0);
    mesh.play({ pose: turning, tick: 10, reduced: false });
    expect(weights()).toEqual(moving);
    mesh.play({ pose, tick: 0, reduced: false });
    expect(weights()).toEqual(initial);
    mesh.play({ pose: turning, tick: 10, reduced: false });
    mesh.build();
    mesh.play({ pose, tick: 11, reduced: false });
    expect(weights()[2]).toBe(0);
    mesh.dispose();
});

it('respects reduced motion on a whole swimmer while keeping player-triggered clips active', () => {
    const [tail, fin] = model.parts!;
    const whole = { ...fin, whole: true as const, blocks: [] };
    const mesh = new CreationMesh({ ...model, parts: [whole, { ...tail, ability: 'Interact' }] }, new MeshLambertMaterial());
    mesh.play({ pose, tick: 15, reduced: true });
    expect(mesh.root.children[0].rotation.x).toBe(0);
    expect(mesh.pieces[0].surface.mesh.rotation.y).not.toBe(0);
    mesh.dispose();
});

it('drives the wave from the head towards the tail on both sides of a flipped copy', () => {
    for (const flip of [false, true]) {
        const swimmer = designSwimmer(fish, { flip, rounded: false, eye: false, fin: false, tail: false });
        const mesh = new CreationMesh(swimmer, new MeshLambertMaterial());
        const geometry = mesh.pieces[0].surface.mesh.geometry;
        const vertices = geometry.getAttribute('position');
        const [sine, cosine] = geometry.morphAttributes.position!;
        let head = 0, tail = 0;
        for (let i = 1; i < vertices.count; i++) {
            const x = vertices.getX(i);
            if (flip ? x > vertices.getX(head) : x < vertices.getX(head)) {
                head = i;
            }
            if (flip ? x < vertices.getX(tail) : x > vertices.getX(tail)) {
                tail = i;
            }
        }
        const amplitude = (index: number) => Math.hypot(sine.getZ(index), cosine.getZ(index));
        expect(amplitude(tail)).toBeGreaterThan(amplitude(head) * 10);
        expect(cosine.getZ(head)).toBeCloseTo(0);
        mesh.dispose();
    }
});

it('raises the nose on a jump and steers the tail in the same world direction for either drawing', () => {
    for (const flip of [false, true]) {
        const swimmer = designSwimmer(fish, { flip, rounded: false, eye: false, fin: false, tail: false });
        const mesh = new CreationMesh(swimmer, new MeshLambertMaterial());
        const body = mesh.pieces[0].surface.mesh;
        const jump = { ...pose, rz: -.4 };
        mesh.root.rotation.set(0, 0, jump.rz, 'YXZ');
        mesh.play({ pose: jump, tick: 0, reduced: false });
        expect(body.localToWorld(new Vector3(flip ? 1 : -1, 0, 0)).y).toBeGreaterThan(0);
        mesh.root.rotation.set(0, 0, 0);
        const vertices = body.geometry.getAttribute('position');
        let tail = 0;
        for (let i = 1; i < vertices.count; i++) {
            if (flip ? vertices.getX(i) < vertices.getX(tail) : vertices.getX(i) > vertices.getX(tail)) {
                tail = i;
            }
        }
        const tailZ = () => body.localToWorld(body.getVertexPosition(tail, new Vector3())).z;
        mesh.play({ pose, tick: 10, reduced: false });
        const straight = tailZ();
        mesh.play({ pose: { ...pose, yaw: -.4 }, tick: 0, reduced: false });
        mesh.play({ pose, tick: 10, reduced: false });
        expect(tailZ() - straight).toBeGreaterThan(.05);
        mesh.dispose();
    }
});

it('contracts a pulsing swimmer across the bell then releases without a sideways tail wave', () => {
    const mesh = new CreationMesh({ ...fish, swim: { ...fish.swim!, personality: 'Pulsing' } }, new MeshLambertMaterial());
    const surface = mesh.pieces[0].surface.mesh;
    function width(swimTicks: number, reduced = false) {
        mesh.play({ pose: { ...pose, swimTicks }, tick: swimTicks, reduced });
        const vertices = surface.geometry.getAttribute('position');
        let span = 0;
        for (let i = 0; i < vertices.count; i++) {
            const p = surface.getVertexPosition(i, new Vector3());
            span = Math.max(span, Math.abs(p.x));
        }
        return span;
    }
    const resting = width(0);
    expect(width(15)).toBeLessThan(resting * .95);
    expect(width(60)).toBeCloseTo(resting);
    expect(width(15, true)).toBeCloseTo(resting);
    mesh.dispose();
});

it('curls trailing arms in different directions while leaving the head and reduced pose still', () => {
    const grid = fish.sketch.grid.map((_, index) => {
        const x = index % 64, y = Math.floor(index / 64);
        return Number(x >= 12 && x < 52 && y >= 10 && y < 52 && (y < 30 || x % 10 < 4));
    });
    const item: WorldObject = {
        ...fish,
        sketch: { ...fish.sketch, grid },
        swim: { ...fish.swim!, personality: 'Rippling' }
    };
    const mesh = new CreationMesh(item, new MeshLambertMaterial());
    const surface = mesh.pieces[0].surface.mesh;
    function offsets(tick: number, reduced: boolean) {
        mesh.play({ pose, tick, reduced });
        const vertices = surface.geometry.getAttribute('position');
        const tips: number[] = [];
        let head = 0;
        for (let i = 0; i < vertices.count; i++) {
            const position = surface.getVertexPosition(i, new Vector3());
            const offset = position.z - vertices.getZ(i);
            if (vertices.getY(i) > 3) {
                head = Math.max(head, Math.abs(offset));
            }
            if (vertices.getY(i) < .1) {
                tips.push(offset);
            }
        }
        return { head, left: Math.min(...tips), right: Math.max(...tips) };
    }
    const curl = offsets(0, false);
    expect(curl.head).toBe(0);
    expect(curl.left).toBeLessThan(-.05);
    expect(curl.right).toBeGreaterThan(.05);
    expect(offsets(10, false)).not.toEqual(curl);
    expect(offsets(15, true)).toEqual({ head: 0, left: 0, right: 0 });
    mesh.dispose();
});
