import * as THREE from 'three';
import {
    expect,
    it
} from 'vitest';

import { recordDisposals } from '../../../game-assets/three/record-disposals.ts';

import { travelParts } from '../../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createClip } from '../../../../../apps/fjordfall/src/parts/animation/animation.ts';
import {
    idleInput,
    SoloPlay
} from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { readWorldFile } from '../../../../../apps/fjordfall/src/world/world-file.ts';
import {
    art,
    boot,
    models,
    world
} from './travel-fixture.ts';

function visible(creation: CreationMesh, tint: number) {
    const meshes: THREE.Mesh[] = [];
    creation.root.updateMatrixWorld(true);
    creation.root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh && !(node.geometry instanceof THREE.BoxGeometry) && node.material.color?.getHex() === tint) {
            meshes.push(node);
        }
    });
    return meshes;
}

function visibleStruts(creation: CreationMesh) {
    const links: THREE.Mesh[] = [];
    creation.root.updateMatrixWorld(true);
    creation.travel!.root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh && node.geometry instanceof THREE.BoxGeometry) {
            links.push(node);
        }
    });
    return links;
}

function bounds(mesh: THREE.Mesh) {
    return new THREE.Box3().setFromObject(mesh, true);
}

// A folded feather can surround a strut in projection while missing it in depth.
function touchesStrut(strut: THREE.Mesh, mesh: THREE.Mesh) {
    const local = strut.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    strut.geometry.computeBoundingBox();
    const box = strut.geometry.boundingBox!;
    const triangle = new THREE.Triangle();
    const vertices = [triangle.a, triangle.b, triangle.c];
    const index = mesh.geometry.index;
    const count = index?.count ?? mesh.geometry.attributes.position.count;
    for (let i = 0; i < count; i += 3) {
        for (let j = 0; j < 3; j++) {
            mesh.getVertexPosition(index?.getX(i + j) ?? i + j, vertices[j]).applyMatrix4(local);
        }
        if (box.intersectsTriangle(triangle)) {
            return true;
        }
    }
    return false;
}

it.each([[0, 2], [1, 4]])('keeps each wing and wheel connected on a reopened trout facing %i through takeoff and landing', async (forward, wheelCount) => {
    const trout = { ...boot, sketch: createTrout(), turns: 1, forward, x: 6, z: 10 };
    const file = new File([JSON.stringify({ ...world, objects: [trout] })], 'bay.json');
    const imported = await readWorldFile(file);
    expect(imported.left).toBeUndefined();
    const item = imported.right!.objects[0];
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(item, paint);
    creation.root.rotation.y = item.turns * Math.PI / 2;
    const pose = new SoloPlay(imported.right!).advance(0, idleInput).poses[0];
    function checkContact(expectedWheels: number) {
        const links = visibleStruts(creation);
        const wings = visible(creation, travelParts.wings.tint);
        const wheels = visible(creation, travelParts.wheels.tint);
        expect(wings).toHaveLength(2);
        expect(wheels).toHaveLength(expectedWheels);
        for (const part of wings.concat(wheels)) {
            expect(links.some((link) => touchesStrut(link, part) && touchesStrut(link, creation.pieces[0].surface.mesh))).toBe(true);
        }
    }
    function takeOffAndLand() {
        checkContact(wheelCount);
        creation.play({ pose: { ...pose, travel: { flying: true, metres: 2 } }, tick: 9, reduced: false });
        checkContact(0);
        creation.play({ pose: { ...pose, travel: { flying: false, metres: 4 } }, tick: 30, reduced: false });
        checkContact(wheelCount);
    }
    try {
        takeOffAndLand();
        await creation.travel!.load(models(art), () => {});
        for (const pair of Object.values(travelParts)) {
            expect(visible(creation, pair.tint)[0].material).toBeInstanceOf(THREE.MeshStandardMaterial);
        }
        takeOffAndLand();
    }
    finally {
        creation.dispose();
        paint.dispose();
    }
});

it('rolls the real wheels in proportion to signed metres and flaps symmetrically only in flight', async () => {
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh({ ...boot, forward: 1 }, material);
    try {
        const frame = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput);
        const pose = frame.poses[0];
        const before = creation.drawingBounds();
        await creation.travel!.load(models(art), () => {});
        const wings = visible(creation, travelParts.wings.tint);
        const wheels = visible(creation, travelParts.wheels.tint);
        expect(wings).toHaveLength(2);
        expect(wheels).toHaveLength(4);
        expect(wings.concat(wheels).every((part) => part.material instanceof THREE.MeshStandardMaterial)).toBe(true);
        expect(creation.drawingBounds()).toEqual(before);
        const rest = bounds(wings[0]).max.y;
        const radius = bounds(wheels[0]).max.y / 2;
        const angle = (wheel: THREE.Mesh) => {
            const axis = new THREE.Vector3(1, 0, 0).transformDirection(wheel.matrixWorld);
            return Math.atan2(axis.y, axis.x);
        };
        for (const direction of [1, -1, 0]) {
            const travel = { flying: false, metres: direction * radius };
            creation.play({ pose: { ...pose, travel }, tick: 50, reduced: false });
            creation.root.updateMatrixWorld(true);
            expect(bounds(wings[0]).max.y).toBeCloseTo(rest);
            for (const wheel of wheels) {
                expect(bounds(wheel).min.y).toBeCloseTo(0, 2);
                expect(angle(wheel)).toBeCloseTo(direction, 2);
            }
        }
        const flight = { ...pose, travel: { flying: true, metres: radius } };
        creation.play({ pose: flight, tick: 10, reduced: false });
        creation.root.updateMatrixWorld(true);
        const peak = bounds(wings[0]).max.y;
        expect(peak).toBeGreaterThan(rest);
        expect(bounds(wings[1]).max.y).toBeCloseTo(peak);
        creation.play({ pose: flight, tick: 21, reduced: false });
        creation.root.updateMatrixWorld(true);
        expect(bounds(wings[0]).max.y).not.toBeCloseTo(peak);
        creation.play({ pose: flight, tick: 10, reduced: true });
        expect(visible(creation, travelParts.wheels.tint)).toHaveLength(0);
        creation.root.updateMatrixWorld(true);
        expect(bounds(wings[0]).max.y).toBeCloseTo(rest);
        expect(angle(wheels[0])).toBeCloseTo(0);
        creation.play({ pose, tick: 10, reduced: false });
        creation.root.updateMatrixWorld(true);
        expect(bounds(wings[0]).max.y).toBeCloseTo(rest);
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('keeps distinct tinted markers on load failure and never fetches unknown parts or revisions', async () => {
    const material = new THREE.MeshLambertMaterial();
    const downloads: string[] = [];
    const fetch = async (url: RequestInfo | URL) => {
        downloads.push(String(url));
        return new Response('', { status: 404 });
    };
    const bank = models(fetch);
    for (const identity of [{ asset: 'atlas-beacon' }, { revision: '9' }, {}]) {
        const wings = { ...travelParts.wings, ...identity, tint: 0xc83163 };
        const wheels = { ...travelParts.wheels, ...identity, tint: 0x329743 };
        const creation = new CreationMesh({ ...boot, travelDesign: { version: 1, wings, wheels } }, material);
        try {
            await creation.travel!.load(bank, () => {});
            expect(downloads.toSorted()).toEqual('asset' in identity || 'revision' in identity ? [] : ['feather-wing', 'spoke-wheel']);
            const wing = visible(creation, wings.tint)[0];
            const wheel = visible(creation, wheels.tint)[0];
            expect(bounds(wing).min.y).toBeGreaterThan(bounds(wheel).max.y);
            expect(bounds(wheel).min.y).toBeCloseTo(0);
        }
        finally {
            creation.dispose();
        }
    }
    material.dispose();
});

it('cancels both pending loads when the drawing is replaced and never redraws a stale model', async () => {
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(boot, material);
    const signals: AbortSignal[] = [];
    const request = Promise.withResolvers<Response>();
    const staleFrames: string[] = [];
    const redraw = () => staleFrames.push(creation.root.uuid);
    const pending = creation.travel!.load(
        models(async (_, init) => {
            signals.push(init!.signal!);
            return request.promise;
        }),
        redraw
    );
    creation.dispose();
    creation.dispose();
    request.resolve(new Response('', { status: 404 }));
    await pending;
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    expect(staleFrames).toEqual([]);
    material.dispose();
});

it('keeps a sparse frame and its mounts together through an off-centre whole-model pivot', async () => {
    const sketch = { ...world.sketch, depth: 1, overrides: { 0: 2, 63: 3, 4032: 2, 4095: 3 } };
    const whole = {
        whole: true,
        id: 'body',
        name: 'Body',
        blocks: [],
        locked: false,
        hidden: false,
        pivot: 0,
        axis: 'y',
        travel: 1,
        light: '#ffffff',
        ability: 'Automatic',
        clip: createClip('Swing', 'y', 1)
    } as const;
    const item = { ...boot, sketch, parts: [whole], scale: 2, forward: 1 };
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(item, material);
    const bank = models(art);
    try {
        const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
        await creation.travel!.load(bank, () => {});
        const wings = visible(creation, travelParts.wings.tint);
        const wheels = visible(creation, travelParts.wheels.tint);
        expect(wheels.length).toBeGreaterThan(0);
        const before = creation.drawingBounds();
        const left = wings.find((mesh) => bounds(mesh).max.z < 0)!;
        const right = wings.find((mesh) => bounds(mesh).min.z > 0)!;
        expect(bounds(left).max.z).toBeCloseTo(before.min.z, 1);
        expect(bounds(right).min.z).toBeCloseTo(before.max.z, 1);
        const pivot = new THREE.Vector3(-6.3, 12.7, 0);
        const initial = wings.concat(wheels).map((mesh) => mesh.getWorldPosition(new THREE.Vector3()));
        creation.play({ pose, tick: 15, reduced: false });
        creation.root.updateMatrixWorld(true);
        for (const [i, mesh] of wings.concat(wheels).entries()) {
            const expected = initial[i].sub(pivot).applyEuler(new THREE.Euler(0, Math.PI / 3, 0)).add(pivot);
            expect(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-5);
        }
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('bridges a hole to occupied blocks as a hand-animated piece rises', () => {
    const sketch = { ...world.sketch, depth: 1, overrides: { 0: 2, 10: 3 } };
    const part = {
        id: 'bar',
        name: 'Bar',
        blocks: [0, 10],
        locked: false,
        hidden: false,
        pivot: 0,
        axis: 'y',
        travel: 10,
        light: '#ffffff',
        ability: 'Automatic',
        clip: createClip('Bob', 'y', 10)
    } as const;
    const item = { ...boot, sketch, parts: [part], scale: 1, forward: 1 };
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(item, material);
    try {
        const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
        creation.play({ pose, tick: 30, reduced: false });
        const body = creation.drawingBounds();
        expect(body.min.y).toBeCloseTo(1);
        const mounts: THREE.Box3[] = [];
        creation.travel!.root.traverseVisible((mesh) => {
            if (mesh instanceof THREE.Mesh) {
                mounts.push(bounds(mesh));
            }
        });
        for (const part of [...visible(creation, travelParts.wings.tint), ...visible(creation, travelParts.wheels.tint)]) {
            const attached = mounts.some((link) => link.intersectsBox(bounds(part)) && link.intersectsBox(body) && (link.min.x <= -.45 || link.max.x >= .45));
            expect(attached).toBe(true);
        }
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('updates paused art on arrival and frees its shared geometry only after the last drawing closes', async () => {
    const bank = models(art);
    const material = new THREE.MeshLambertMaterial();
    const first = new CreationMesh(boot, material);
    const second = new CreationMesh(boot, material);
    const displayed = new Set<number>();
    function redraw() {
        for (const { tint } of Object.values(travelParts)) {
            if (visible(first, tint).some((mesh) => mesh.material instanceof THREE.MeshStandardMaterial)) {
                displayed.add(tint);
            }
        }
    }
    try {
        await Promise.all([first.travel!.load(bank, redraw), second.travel!.load(bank, () => {})]);
        expect(displayed).toEqual(new Set([travelParts.wings.tint, travelParts.wheels.tint]));
        const wing = visible(first, travelParts.wings.tint)[0];
        const released = recordDisposals(wing.geometry);
        first.dispose();
        await Promise.resolve();
        expect(released).toEqual([]);
        expect(visible(second, travelParts.wings.tint)[0].geometry).toBe(wing.geometry);
        second.dispose();
        await Promise.resolve();
        expect(released).toEqual([wing.geometry.uuid]);
    }
    finally {
        first.dispose();
        second.dispose();
        material.dispose();
    }
});

it('opens folded wings and retracts the entire undercarriage until landing', async () => {
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh({ ...boot, forward: 1 }, paint);
    const pose = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput).poses[0];
    try {
        const body = creation.drawingBounds();
        const markers = visible(creation, travelParts.wings.tint).map(bounds).sort((a, b) => a.min.z - b.min.z);
        expect(markers[0].max.z).toBeCloseTo(body.min.z, 2);
        expect(markers[1].min.z).toBeCloseTo(body.max.z, 2);
        await creation.travel!.load(models(art), () => {});
        const wings = visible(creation, travelParts.wings.tint);
        const span = () => bounds(wings[0]).union(bounds(wings[1])).getSize(new THREE.Vector3()).z;
        const folded = span();
        creation.play({ pose: { ...pose, travel: { flying: true, metres: 4 } }, tick: 0, reduced: false });
        expect(visible(creation, travelParts.wheels.tint)).toHaveLength(0);
        expect(span()).toBeGreaterThan(folded * 1.2);
        creation.travel!.root.traverseVisible((node) => {
            if (node instanceof THREE.Mesh) {
                expect(bounds(node).min.y).toBeGreaterThanOrEqual(body.min.y - .001);
            }
        });
        creation.play({ pose: { ...pose, travel: { flying: false, metres: 4 } }, tick: 30, reduced: false });
        const wheels = visible(creation, travelParts.wheels.tint);
        expect(wheels).toHaveLength(4);
        for (const wheel of wheels) {
            expect(bounds(wheel).min.y).toBeCloseTo(0, 2);
        }
        expect(span()).toBeCloseTo(folded);
    }
    finally {
        creation.dispose();
        paint.dispose();
    }
});

it('banks a companion’s wings into turns, levels out and respects reduced motion', () => {
    const play = new SoloPlay({ ...world, objects: [boot] });
    play.startAtCreation(boot.id, .46, { travelling: true, movement: 'Fly' });
    const bird = play.setCompanion({ home: boot, travelling: true, here: true, movement: 'Fly' })!;
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(bird, paint);
    function bank(turn: number, reduced = false) {
        for (let i = 0; i < 40; i++) {
            play.advance(1 / 60, { ...idleInput, turn });
        }
        const frame = play.advance(0, idleInput);
        const pose = frame.poses.find((entry) => entry.id === bird.id)!;
        creation.play({ pose, tick: frame.tick, reduced });
        const [a, b] = visible(creation, travelParts.wings.tint).map((mesh) => bounds(mesh).max.y);
        return b - a;
    }
    try {
        expect(bank(0)).toBeCloseTo(0);
        const right = bank(1);
        expect(Math.abs(right)).toBeGreaterThan(.05);
        expect(bank(-1) * right).toBeLessThan(0);
        expect(bank(0)).toBeCloseTo(0);
        expect(bank(1, true)).toBeCloseTo(0);
    }
    finally {
        creation.dispose();
        paint.dispose();
    }
});

it('folds a feathered flyer without wheels after landing, even with motion reduced', async () => {
    const bird = { ...boot, forward: 1, travelDesign: { version: 1 as const, wings: travelParts.wings } };
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(bird, paint);
    try {
        creation.build();
        await creation.travel!.load(models(art), () => {});
        const pose = new SoloPlay({ ...world, objects: [bird] }).advance(0, idleInput).poses[0];
        function width(flying: boolean) {
            creation.play({ pose: { ...pose, travel: { flying, metres: 0 } }, tick: 20, reduced: true });
            const [left, right] = visible(creation, travelParts.wings.tint).map(bounds);
            return left.union(right).getSize(new THREE.Vector3()).z;
        }
        const flight = width(true);
        expect(width(false)).toBeLessThan(flight * .9);
        expect(width(true)).toBeCloseTo(flight);
    }
    finally {
        creation.dispose();
        paint.dispose();
    }
});

it('gathers before opening the wings and folds from the current angle on an early landing', async () => {
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh({ ...boot, forward: 1 }, paint);
    const pose = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput).poses[0];
    try {
        await creation.travel!.load(models(art), () => {});
        const [wing] = visible(creation, travelParts.wings.tint);
        function sample(tick: number, flying: boolean) {
            creation.play({ pose: { ...pose, travel: { flying, metres: 0 } }, tick, reduced: false });
            return wing.getWorldQuaternion(new THREE.Quaternion());
        }
        const folded = sample(0, false);
        expect(folded.angleTo(sample(1, true))).toBeLessThan(.2);
        const opening = sample(6, true);
        expect(folded.angleTo(opening)).toBeGreaterThan(.4);
        const braking = sample(7, false);
        expect(opening.angleTo(braking)).toBeLessThan(.25);
        expect(braking.angleTo(sample(7, false))).toBeCloseTo(0);
        expect(sample(21, false).angleTo(folded)).toBeCloseTo(0);
    }
    finally {
        creation.dispose();
        paint.dispose();
    }
});

it('banks a player-flown drawing through reversals without needing a joint or a companion', () => {
    const play = new SoloPlay({ ...world, objects: [boot] }, boot.id, { mode: 'workshop' });
    function steer(turn: number) {
        const input = { ...idleInput, turn, move: 1, lift: 1 };
        const pose = play.advance(.2, input).poses[0];
        expect(pose.travel?.flying).toBe(true);
        return pose.turnDegrees!;
    }
    const first = steer(1);
    expect(Math.abs(first)).toBeGreaterThan(1);
    expect(steer(-1) * first).toBeLessThan(0);
});

it('glides during sustained level flight then beats its wings again while climbing', () => {
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(boot, paint);
    const start = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput).poses[0];
    const travel = { flying: true, metres: 0 };
    const span: number[] = [];
    for (let tick = 0; tick < 145; tick++) {
        const pose = { ...start, travel, z: start.z - tick / 18, y: 4 + Math.max(0, tick - 90) / 25 };
        creation.play({ pose, tick, reduced: false });
        const wing = visible(creation, travelParts.wings.tint)[0];
        span.push(bounds(wing).max.y);
    }
    const glide = span.slice(60, 90), climb = span.slice(110);
    expect(Math.max(...glide) - Math.min(...glide)).toBeLessThan(.03);
    expect(Math.max(...climb) - Math.min(...climb)).toBeGreaterThan(.15);
    creation.dispose();
    paint.dispose();
});

it('steers the front axle on a moving kit without a trailer and centres at rest', () => {
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh({ ...boot, forward: 1 }, paint);
    const start = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput).poses[0];
    function axle(tick: number, metres: number, yaw: number) {
        const pose = { ...start, travel: { flying: false, metres }, yaw };
        creation.play({ pose, tick, reduced: false });
        return visible(creation, travelParts.wheels.tint).map((wheel) => {
            const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(wheel.getWorldQuaternion(new THREE.Quaternion()));
            return axis.x;
        });
    }
    const rest = axle(0, 0, 0);
    const right = axle(4, .3, .08);
    expect(right.filter((x, i) => Math.abs(x - rest[i]) > .05)).toHaveLength(2);
    expect(axle(10, .3, .08)).toEqual(rest);
    creation.dispose();
    paint.dispose();
});

it('carries the wing tint through both visible joins when a trout is switched to Fly', async () => {
    const wings = { ...travelParts.wings, tint: 0xffa040 };
    const trout = {
        ...boot,
        sketch: createTrout(),
        forward: 0,
        travelDesign: { version: 1 as const, wings }
    };
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(trout, paint);
    try {
        creation.build();
        await creation.travel!.load(models(art), () => {});
        const feathers = visible(creation, wings.tint);
        expect(feathers).toHaveLength(2);
        const joins = visibleStruts(creation);
        for (const feather of feathers) {
            const join = joins.find((mesh) => touchesStrut(mesh, feather) && touchesStrut(mesh, creation.pieces[0].surface.mesh));
            expect(join?.material).toMatchObject({ color: new THREE.Color(wings.tint) });
        }
    }
    finally {
        creation.dispose();
        paint.dispose();
    }
});
