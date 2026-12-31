import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { recordDisposals } from '../../game-assets/three/record-disposals.ts';

import { AREA } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { FjordScene } from '../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import * as previewCanvas from '../../../../apps/fjordfall/src/scene/preview-canvas.tsx';
import { SwimPreview } from '../../../../apps/fjordfall/src/swimming/swim-preview.tsx';
import { swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../game-assets/three/three-rigid-models.ts';

const world = createWorld('bay');
const fin = { asset: 'striped-fin', revision: '1', face: 0, flip: false, tint: 0xf022ac };
const boot: WorldObject = {
    ...createObject(world, 'boot', { x: 0, z: 0 }),
    sketch: { ...world.sketch, depth: 1, overrides: { 0: 1, 64: 1, 65: 1, 66: 1 } },
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] },
    swimDesign: { version: 1, heading: 'Right', fin }
};
const level = { file: 'tail.glb', bytes: 27952, textureBytes: 0, textureSize: 0, heightMetres: 1, clipSeconds: { Flick: 1 } };
const files = { 'striped-fin': [level], 'atlas-beacon': [level] };
const source = new URL('../../../../assets/3d/striped-fin/striped-fin.glb', import.meta.url);
const rendered = vi.hoisted(() => vi.fn<(scene: THREE.Scene, camera: THREE.Camera) => void>());
vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement = { clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
        readonly shadowMap = { enabled: false };
        setPixelRatio() {}
        getPixelRatio() {
            return 1;
        }
        setSize() {}
        render(scene: THREE.Scene, camera: THREE.Camera) {
            scene.updateMatrixWorld();
            camera.updateMatrixWorld();
            rendered(scene, camera);
        }
        dispose() {}
    }
}));
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    rendered.mockClear();
});
function openScene(models: ThreeRigidModels) {
    const motion = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('window', { matchMedia: () => motion });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, userAgent: 'test' });
    vi.stubGlobal('devicePixelRatio', 2);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const graphics = new GraphicsQuality();
    const scene = new FjordScene({} as HTMLCanvasElement, graphics, models);
    return { scene, graphics, motion };
}
async function readFin() {
    return new Response(Uint8Array.from(await readFile(source)));
}

function visibleFins() {
    const fins: THREE.Mesh[] = [];
    rendered.mock.lastCall![0].traverseVisible((node) => {
        if (node instanceof THREE.Mesh && node.material.color?.getHex() === fin.tint) {
            fins.push(node);
        }
    });
    return fins;
}
it('redraws a paused pair in the current phase, shares geometry across quality changes and releases it once', async () => {
    const models = new ThreeRigidModels({ files, baseUrl: '/', fetch: readFin, parse: parseRigidModel });
    const { scene, graphics, motion } = openScene(models);
    const pair = [boot, { ...boot, id: 'copy', x: 1 }];
    const frame = new SoloPlay({ ...world, objects: pair }).advance(0, idleInput);
    const poses = frame.poses.map((pose, i) => ({ ...pose, swimTicks: i ? 45 : 15 }));
    try {
        scene.show(pair, '', false);
        scene.play({ ...frame, poses, tick: 90 }, 0);
        expect(visibleFins()).toHaveLength(2);
        rendered.mockClear();
        await vi.waitFor(() => expect(rendered.mock.lastCall).toBeDefined());
        const fins = visibleFins();
        expect(fins).toHaveLength(2);
        expect(fins[0].geometry).toBe(fins[1].geometry);
        expect(fins[0].rotation.x).toBeCloseTo(.64);
        expect(fins[1].rotation.x).toBeCloseTo(-.64);
        const released = recordDisposals(fins[0].geometry);
        graphics.choose('Low');
        scene.play({ ...frame, poses, tick: 150 }, 0);
        expect(visibleFins()[0].rotation.x).toBeCloseTo(.64);
        graphics.choose('Ultra');
        motion.matches = true;
        scene.play({ ...frame, poses, tick: 180 }, 0);
        expect(visibleFins()[0].rotation.x).toBeCloseTo(0);
        scene.show([boot], '', false);
        scene.draw();
        expect(visibleFins()).toHaveLength(1);
        expect(released).toEqual([]);
        scene.dispose();
        scene.dispose();
        await Promise.resolve();
        expect(released).toEqual([fins[0].geometry.uuid]);
    }
    finally {
        scene.dispose();
    }
});

it('mounts the hinge on the animated, morphed face and flips the width around its normal', async () => {
    const tail = {
        id: 'tail',
        name: 'Tail',
        blocks: [0, 64],
        pivot: 64,
        axis: 'y',
        travel: 1,
        light: '#ffffff',
        locked: false,
        hidden: false,
        ability: 'Automatic',
        clip: createClip('Swing', 'y', 1)
    } as const;
    const whole = { ...tail, id: 'whole', blocks: [], pivot: 66, whole: true as const, clip: createClip('Bob', 'y', 2) };
    const item = { ...boot, parts: [whole, tail] };
    const pose = new SoloPlay({ ...world, objects: [item] }).advance(0, idleInput).poses[0];
    const models = new ThreeRigidModels({ files, baseUrl: '/', fetch: readFin, parse: parseRigidModel });
    const material = new THREE.MeshLambertMaterial();
    const widths: THREE.Vector3[] = [];
    for (const flip of [false, true]) {
        const creation = new CreationMesh({ ...item, swimDesign: { ...boot.swimDesign!, fin: { ...fin, flip } } }, material);
        try {
            expect(creation.fin).toBeDefined();
            await creation.fin!.load(models, () => {});
            creation.root.rotation.y = Math.PI / 2;
            creation.play({ pose, tick: 0, reduced: false });
            creation.play({ pose: { ...pose, yaw: pose.yaw + .4 }, tick: 15, reduced: false });
            const owner = creation.pieces.find((piece) => piece.surface.faces.includes(0))!.surface;
            const corner = owner.faces.indexOf(0) * 4;
            const vertex = (offset: number) => owner.mesh.localToWorld(owner.mesh.getVertexPosition(corner + offset, new THREE.Vector3()));
            const center = vertex(0).lerp(vertex(2), .5);
            const normal = vertex(1).sub(vertex(0)).cross(vertex(2).sub(vertex(0))).normalize();
            const fluke = creation.root.getObjectByName('Fluke')!;
            expect(fluke.getWorldPosition(new THREE.Vector3()).distanceTo(center)).toBeLessThan(.00001);
            const rotation = fluke.getWorldQuaternion(new THREE.Quaternion());
            expect(new THREE.Vector3(0, 1, 0).applyQuaternion(rotation).dot(normal)).toBeCloseTo(1);
            widths.push(new THREE.Vector3(1, 0, 0).applyQuaternion(rotation));
        }
        finally {
            creation.dispose();
        }
    }
    expect(widths[0].dot(widths[1])).toBeCloseTo(0);
    const hidden = new CreationMesh({ ...item, parts: [{ ...tail, hidden: true }] }, material);
    expect(hidden.fin).toBeUndefined();
    hidden.dispose();
    material.dispose();
});

it('keeps unknown revisions and failed art visible without changing picks or placement height', async () => {
    const downloads: string[] = [];
    const fetch = async (url: RequestInfo | URL) => {
        downloads.push(String(url));
        return new Response('', { status: 404 });
    };
    const { scene } = openScene(new ThreeRigidModels({ files, baseUrl: '/', fetch, parse: parseRigidModel }));
    const point = { x: 400, z: 300 };
    vi.spyOn(THREE.Raycaster.prototype, 'setFromCamera').mockImplementation(function (this: THREE.Raycaster) {
        this.set(new THREE.Vector3(-.1, 2, 0), new THREE.Vector3(0, -1, 0));
    });
    try {
        for (const identity of [{ asset: 'atlas-beacon' }, { revision: '2' }, {}]) {
            const item = { ...boot, swim: undefined, swimDesign: { ...boot.swimDesign!, fin: { ...fin, ...identity, face: 2 } } };
            scene.show([item], '', false);
            await new Promise((resolve) => setTimeout(resolve, 0));
            scene.draw();
            const visible = visibleFins();
            expect(visible).toHaveLength(1);
            const bounds = new THREE.Box3().setFromObject(visible[0], true);
            expect(bounds.min.y).toBeCloseTo(.2);
            expect(bounds.max.y).toBeGreaterThan(.21);
            expect(scene.pick(point)).toEqual({ id: 'boot', block: 0, face: 2 });
            expect(scene.placement(point, { ...item, id: 'pending' }, false)?.height).toBeCloseTo(.2);
            expect(downloads.toSorted()).toEqual('asset' in identity || 'revision' in identity ? [] : ['/tail.glb']);
        }
    }
    finally {
        scene.dispose();
    }
});

it('cancels work when a creation is replaced or the scene closes during a request', async () => {
    const signals: AbortSignal[] = [];
    const request = Promise.withResolvers<Response>();
    const models = new ThreeRigidModels({
        files,
        baseUrl: '/',
        parse: parseRigidModel,
        fetch: async (_, init) => {
            signals.push(init!.signal!);
            return request.promise;
        }
    });
    const { scene } = openScene(models);
    try {
        scene.show([boot], '', false);
        scene.show([], '', false);
        expect(signals[0]?.aborted).toBe(true);
        scene.show([boot], '', false);
        scene.dispose();
        expect(signals[1]?.aborted).toBe(true);
    }
    finally {
        request.resolve(await readFin());
        scene.dispose();
    }
});

it('frames the mounted tail in Follow and Become even before art arrives', async () => {
    const large = {
        ...boot,
        turns: 1,
        sketch: { ...boot.sketch, overrides: { ...boot.sketch.overrides, 1088: 1, 1122: 1 } },
        scale: .75,
        swimDesign: { ...boot.swimDesign!, fin: { ...fin, face: 1088 * 6 } }
    };
    const play = new SoloPlay({ ...world, objects: [large] });
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(large, material);
    const models = new ThreeRigidModels({ files, baseUrl: '/', fetch: readFin, parse: parseRigidModel });
    try {
        for (const mode of ['Follow', 'Become'] as const) {
            const aspect = 16 / 9;
            const view = { id: boot.id, mode };
            const frame = play.advance(0, { ...idleInput, aspect }, view);
            const { x, y, z, pitch, yaw } = frame.camera;
            const camera = new THREE.PerspectiveCamera(58, aspect, .05, 300);
            camera.position.set(x, y, z);
            camera.rotation.set(pitch, yaw, 0, 'YXZ');
            camera.updateMatrixWorld();
            if (mode === 'Follow') {
                await creation.fin!.load(models, () => {});
            }
            const fluke = creation.root.getObjectByName('Fluke');
            if (!(fluke instanceof THREE.Mesh)) {
                throw new Error('Missing fin geometry');
            }
            const pose = frame.poses[0];
            creation.root.position.set(pose.x, pose.y, pose.z);
            creation.root.rotation.y = pose.yaw;
            creation.play({ pose, tick: frame.tick, reduced: false });
            creation.root.updateMatrixWorld(true);
            expect.soft(projectedExtent(fluke, camera), mode).toBeLessThan(1);
        }
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});

it('keeps the full fin in the workshop and placement previews when a full-size swimmer turns', async () => {
    const models = new ThreeRigidModels({ files, baseUrl: '/', fetch: readFin, parse: parseRigidModel });
    const { scene } = openScene(models);
    const grid = Array.from({ length: AREA }, (_, i) => {
        const x = i % 64, row = Math.floor(i / 64);
        return row >= 17 && row <= 46 && x >= 15 && x <= (row < 36 ? 32 : 49) ? 2 : 0;
    });
    const shapes = [
        { placement: true, face: 65370, sketch: { ...world.sketch, grid, depth: 6 } },
        { placement: false, face: 3072, sketch: { ...world.sketch, grid: grid.map((_, i) => i < 640 ? 2 : 0), depth: 4 } }
    ];
    const canvas = vi.spyOn(previewCanvas, 'PreviewCanvas').mockImplementation(() => createElement('canvas'));
    try {
        for (const { placement, face, sketch } of shapes) {
            const swimDesign = { ...boot.swimDesign!, fin: { ...fin, face } };
            const item = { ...boot, turns: 1, sketch, swimDesign };
            renderToStaticMarkup(createElement(SwimPreview, {
                world: { ...world, terrain: swimStarter('Sky Islands'), objects: [item] },
                quality: 'High',
                paused: true,
                placement
            }));
            const draw = canvas.mock.lastCall![0].start(scene);
            draw(0);
            await vi.waitFor(() => expect(visibleFins()[0]?.name).toBe('Fluke'));
            const fluke = visibleFins()[0];
            const camera = rendered.mock.lastCall![1];
            expect.soft(projectedExtent(fluke, camera), placement ? 'placement' : 'workshop').toBeLessThan(1);
        }
    }
    finally {
        scene.dispose();
    }
});

function projectedExtent(fluke: THREE.Mesh, camera: THREE.Camera) {
    let extent = 0;
    for (let i = 0; i < fluke.geometry.attributes.position.count; i++) {
        const vertex = fluke.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(fluke.matrixWorld).project(camera);
        extent = Math.max(extent, Math.abs(vertex.x), Math.abs(vertex.y));
    }
    return extent;
}

it('steers a companion fin through turns without shifting the mount or relying on loaded art', () => {
    const material = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(boot, material);
    const pose = new SoloPlay({ ...world, objects: [boot] }).advance(0, idleInput).poses[0];
    const owner = creation.pieces[0].surface.mesh;
    const hinge = owner.children[0];
    function aim(turnDegrees: number, reduced = false, y = 0) {
        creation.play({ pose: { ...pose, y, swimTicks: 3, turnDegrees }, tick: 3, reduced });
        return new THREE.Vector3(0, 1, 0).applyQuaternion(hinge.quaternion);
    }
    try {
        const ahead = aim(0);
        const joint = hinge.position.clone();
        const right = aim(30);
        const left = aim(-30);
        expect(right.angleTo(left)).toBeGreaterThan(.3);
        expect(ahead.angleTo(right)).toBeCloseTo(ahead.angleTo(left));
        expect(hinge.position.distanceTo(joint)).toBeCloseTo(0);
        expect(ahead.angleTo(aim(0, false, -8))).toBeGreaterThan(.12);
        expect(hinge.position.distanceTo(joint)).toBeCloseTo(0);
        expect(aim(0, true, -8)).toEqual(aim(0, true));
        expect(aim(30, true)).toEqual(aim(0, true));
    }
    finally {
        creation.dispose();
        material.dispose();
    }
});
