import * as THREE from 'three';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { exposedFaces } from '../../../../apps/fjordfall/src/drawing/exposed-faces.ts';
import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { meetingTicks } from '../../../../apps/fjordfall/src/scene/companions/companion-reaction.ts';
import { FjordScene } from '../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import { TerrainMesh } from '../../../../apps/fjordfall/src/scene/landscape/terrain-mesh.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const frame = vi.hoisted(() => vi.fn<(scene: THREE.Scene) => void>());

vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement = {
            clientWidth: 800,
            clientHeight: 600,
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
        };
        readonly shadowMap = { enabled: false };
        private ratio = 1;
        setPixelRatio(value: number) {
            this.ratio = value;
        }
        getPixelRatio() {
            return this.ratio;
        }
        setSize() {}
        render(scene: THREE.Scene) {
            scene.updateMatrixWorld();
            frame(scene);
        }
        dispose() {}
    }
}));

afterEach(() => {
    frame.mockClear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function openScene() {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('window', { matchMedia: () => new EventTarget() });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    vi.stubGlobal('devicePixelRatio', 2);
    const graphics = new GraphicsQuality();
    const scene = new FjordScene({} as HTMLCanvasElement, graphics);
    return { frames, graphics, scene };
}

it('picks the same distant cliff for terrain edits at every graphics setting', () => {
    const { frames, graphics, scene } = openScene();
    vi.spyOn(THREE.Raycaster.prototype, 'setFromCamera').mockImplementation(function (this: THREE.Raycaster) {
        this.set(new THREE.Vector3(0.5, 60, 0.5), new THREE.Vector3(-1, -1, 0).normalize());
    });
    const terrain = createTerrain('Fjordfall', 256, 1);
    try {
        for (const quality of ['Medium', 'Low', 'High', 'Ultra'] as const) {
            graphics.choose(quality);
            scene.draw();
            scene.environment(terrain);
            while (frames.length) {
                frames.shift()!(0);
            }
            const hit = scene.ground({ x: 400, z: 300 });
            expect(hit?.x, quality).toBeCloseTo(-37.5);
            expect(hit?.z, quality).toBeCloseTo(0.5);
        }
    }
    finally {
        scene.dispose();
    }
});

it('keeps distant placement landmarks out of the fog after zooming and refocusing', () => {
    const { scene } = openScene();
    const world = createWorld('bay');
    const item = { ...createObject(world, 'fish', { x: 3, z: 10 }), sketch: createTrout() };
    try {
        scene.environment(createTerrain('Archipelago', 256, 715));
        scene.edit({ worldId: world.id, mode: 'Build', purpose: 'placement', item });
        expect.soft(frame.mock.lastCall![0].fog).toBeNull();
        scene.focus(item);
        for (let i = 0; i < 8; i++) {
            scene.orbit(0, 0, 1.4);
        }
        expect(frame.mock.lastCall![0].fog).toBeNull();
        scene.edit({ worldId: world.id, mode: 'Build', item });
        expect(frame.mock.lastCall![0].fog).not.toBeNull();
        scene.play(new SoloPlay(world).advance(0, idleInput), 0);
        expect(frame.mock.lastCall![0].fog).not.toBeNull();
    }
    finally {
        scene.dispose();
    }
});

function expectSunlightAt(point: THREE.Vector3) {
    const rendered = frame.mock.lastCall![0];
    const sun = rendered.children.find((node) => node instanceof THREE.DirectionalLight)!;
    expect(sun.castShadow).toBe(true);
    sun.shadow.updateMatrices(sun);
    const projected = point.project(sun.shadow.camera);
    expect(Math.max(...projected.toArray().map(Math.abs))).toBeLessThan(1);
    return sun.position.clone().sub(sun.target.position).normalize();
}

it('keeps the shadow camera on the editor focus and follows the player without changing the sun direction', () => {
    const { graphics, scene } = openScene();
    const world = createWorld('highlands');
    const item = { ...createObject(world, 'fish', { x: 100, z: 0 }), sketch: createTrout() };
    const play = new SoloPlay(world).advance(0, idleInput);
    try {
        for (const quality of ['High', 'Ultra'] as const) {
            graphics.choose(quality);
            scene.environment(createTerrain('Blank world', 256, 1));
            scene.edit({ worldId: world.id, mode: 'Build' });
            scene.focus(undefined);
            const direction = expectSunlightAt(new THREE.Vector3());
            scene.focus(item);
            expect(expectSunlightAt(new THREE.Vector3(100, 0, 0))).toEqual(direction);
            scene.play({ ...play, camera: { ...play.camera, x: -95, y: 24, z: 72 } }, 1 / 60);
            expect(expectSunlightAt(new THREE.Vector3(-95, 24, 72))).toEqual(direction);
        }
    }
    finally {
        scene.dispose();
    }
});

it('shows the lagoon under the swimmer before the first streaming callback', () => {
    const { scene } = openScene();
    const terrain = createTerrain('Archipelago', 256, 715);
    const world = { ...createWorld('lagoon'), terrain };
    const fish = {
        ...createObject(world, 'fish', { x: 34, z: 34 }),
        sketch: createTrout(),
        swim: { mode: 'Free swim' as const, radius: 6, personality: 'Curious' as const, route: [] }
    };
    try {
        scene.environment(terrain);
        scene.show([fish], '', false);
        const play = new SoloPlay({ ...world, objects: [fish] }).advance(0, idleInput);
        scene.play({ ...play, camera: { ...play.camera, x: 34, y: 2, z: 40 } }, 0);
        const ray = new THREE.Raycaster(new THREE.Vector3(34, 40, 34), new THREE.Vector3(0, -1, 0));
        const ground = frame.mock.lastCall![0].children.find((node) => node instanceof TerrainMesh)!;
        expect(ray.intersectObjects(ground.children).length).toBeGreaterThan(0);
    }
    finally {
        scene.dispose();
    }
});

it('shows the whole far bank with its roof and pine crowns in the first shore frame', () => {
    const { scene } = openScene();
    const terrain = starterTerrain('Archipelago');
    const world = { ...createWorld('jetty'), terrain };
    const fish = {
        ...createObject(world, 'trout', { x: 13.5, z: 27.5 }),
        sketch: createTrout(),
        swim: { mode: 'Free swim' as const, radius: 6, personality: 'Curious' as const, route: [] }
    };
    try {
        scene.environment(terrain);
        scene.show([fish], '', false);
        const play = new SoloPlay({ ...world, objects: [fish] }).advance(0, idleInput);
        scene.play(play, 0);
        const ground = frame.mock.lastCall![0].children.find((node) => node instanceof TerrainMesh)!;
        function surface(x: number, z: number) {
            const ray = new THREE.Raycaster(new THREE.Vector3(x, 40, z), new THREE.Vector3(0, -1, 0));
            return ray.intersectObjects(ground.children)[0]?.point.y;
        }
        expect(surface(13.5, 37.5)).toBe(0);
        expect(surface(13.5, 27.5)).toBe(0);
        expect(surface(9.5, 13.5)).toBe(7);
        expect(surface(20.5, 13.5)).toBe(10);
    }
    finally {
        scene.dispose();
    }
});

it('keeps glass and animated water translucent when placement ends and stops refreshing when disposed', () => {
    vi.useFakeTimers();
    const { scene } = openScene();
    const world = createWorld('bay');
    const item = { ...createObject(world, 'fish', { x: 0, z: 7 }), sketch: createTrout() };
    const vertexCount = [...exposedFaces(computeVolume(item.sketch).cells)].length * 4;
    function renderedPaint() {
        const materials: THREE.MeshLambertMaterial[] = [];
        frame.mock.lastCall![0].traverse((node) => {
            if (
                node instanceof THREE.Mesh && node.material instanceof THREE.MeshLambertMaterial && node.geometry.getAttribute('position').count === vertexCount
            ) {
                materials.push(node.material);
            }
        });
        expect(materials).toHaveLength(1);
        return materials[0];
    }
    try {
        scene.show([item], '', false);
        scene.draw();
        expect(renderedPaint().transparent).toBe(false);
        const wet = { ...item, surfaceEffects: { 3: 'Water' as const } };
        scene.show([wet], '', { ghosts: [wet.id], invalid: false, isolated: false });
        scene.draw();
        expect(renderedPaint()).toMatchObject({ transparent: true, opacity: .62 });
        scene.show([wet], '', false);
        scene.draw();
        expect(renderedPaint()).toMatchObject({ transparent: true, opacity: 1 });
        const version = renderedPaint().map!.version;
        vi.advanceTimersByTime(250);
        expect(renderedPaint().map!.version).toBeGreaterThan(version);
        scene.show([{ ...item, sketch: { ...item.sketch, grid: item.sketch.grid.map((ink) => ink === 3 ? 51 : ink) } }], '', false);
        scene.draw();
        expect(renderedPaint()).toMatchObject({ transparent: true, opacity: 1 });
    }
    finally {
        scene.dispose();
        const pending = vi.getTimerCount();
        vi.useRealTimers();
        expect(pending).toBe(0);
    }
});

it('projects a placement shadow under each raised ghost on Low and removes it on commit', () => {
    const { scene, graphics } = openScene();
    const item = { ...createObject(createWorld('cove'), 'bird', { x: 5, z: 2 }), sketch: createTrout(), height: 4 };
    const flock = [item, { ...item, id: 'second', x: -5 }];
    try {
        graphics.choose('Low');
        scene.environment(createTerrain('Blank world', 256, 4));
        scene.show(flock, item.id, { ghosts: flock.map((o) => o.id), invalid: false, isolated: false });
        scene.draw();
        function shadows() {
            const visible: THREE.Object3D[] = [];
            frame.mock.lastCall![0].traverseVisible((node) => {
                if (node.name === 'Placement shadow') {
                    visible.push(node);
                }
            });
            return visible;
        }
        expect(shadows()).toHaveLength(2);
        expect(shadows().map((s) => s.position.x)).toEqual([5, -5]);
        for (const shadow of shadows()) {
            expect(shadow.position.y).toBeCloseTo(0, 1);
        }
        scene.show(flock, item.id, false);
        scene.draw();
        expect(shadows()).toHaveLength(0);
    }
    finally {
        scene.dispose();
    }
});

it('keeps the chosen flight height while dragging over open ground', () => {
    const { scene } = openScene();
    const item = { ...createObject(createWorld('cove'), 'bird', { x: 6, z: 3 }), height: 4, sketch: createTrout() };
    try {
        scene.survey({ x: 3.7, z: 4.3 });
        expect(scene.placement({ x: 400, z: 300 }, item, false)).toMatchObject({ height: 4, x: 3.7, z: 4.3 });
    }
    finally {
        scene.dispose();
    }
});

it('shadows streamed solid terrain but lets sunlight through the lagoon at every quality', () => {
    const { frames, graphics, scene } = openScene();
    try {
        graphics.choose('High');
        scene.environment(starterTerrain('Archipelago'));
        scene.draw();
        while (frames.length) {
            frames.shift()!(0);
        }
        const ground = frame.mock.lastCall![0].children.find((node) => node instanceof TerrainMesh)!;
        const ray = new THREE.Raycaster(new THREE.Vector3(13.5, 40, 27.5), new THREE.Vector3(0, -1, 0));
        const hits = ray.intersectObjects(ground.children);
        const water = hits[0].object;
        const floor = hits.find((hit) => hit.point.y < 0)!.object;
        for (const quality of ['High', 'Low', 'Ultra', 'Medium'] as const) {
            graphics.choose(quality);
            scene.draw();
            const shadows = quality === 'High' || quality === 'Ultra';
            expect(floor.castShadow, quality).toBe(shadows);
            expect(floor.receiveShadow, quality).toBe(shadows);
            expect(water.castShadow, quality).toBe(false);
            expect(water.receiveShadow, quality).toBe(shadows);
            expect(ray.intersectObjects(ground.children)[0].object).toBe(water);
        }
    }
    finally {
        scene.dispose();
    }
});

it('shadows the first nine chunks even when a preview freezes before streaming starts', () => {
    const { graphics, scene } = openScene();
    try {
        graphics.choose('Ultra');
        scene.environment(createTerrain('Blank world', 256, 1));
        scene.draw();
        scene.freezePreview();
        const ground = frame.mock.lastCall![0].children.find((node) => node instanceof TerrainMesh)!;
        expect(ground.children).toHaveLength(9);
        expect(ground.children.every((chunk) => chunk.castShadow && chunk.receiveShadow)).toBe(true);
    }
    finally {
        scene.dispose();
    }
});

it('casts the shadow of a newly placed creation without waiting for another chunk or quality change', () => {
    const { graphics, scene } = openScene();
    const world = createWorld('meadow');
    const item = { ...createObject(world, 'trout', { x: 2, z: 3 }), sketch: createTrout() };
    try {
        graphics.choose('High');
        scene.environment(createTerrain('Blank world', 256, 1));
        scene.freezePreview();
        const rendered = frame.mock.lastCall![0];
        const previous = new Set(rendered.children);
        scene.show([item], '', false);
        scene.draw();
        const creation = rendered.children.find((node) => !previous.has(node))!;
        const surface = creation.getObjectByProperty('type', 'Mesh')!;
        expect(surface.castShadow).toBe(true);
        expect(surface.receiveShadow).toBe(true);
    }
    finally {
        scene.dispose();
    }
});

it('keeps both seated greetings visible and releases the spare chair after the visit or home removal', () => {
    const { scene } = openScene();
    const world = { ...createWorld('visit'), sketch: createTrout() };
    const owner = createObject(world, 'owner', { x: 2, z: 4 });
    const guest = createObject(world, 'guest', { x: 5, z: 4 });
    const objects = [owner, guest];
    const play = new SoloPlay({ ...world, objects }).advance(0, idleInput);
    const show = (tick: number) => scene.play({ ...play, tick }, 0);
    const hello = () =>
        scene.introduceFriends({
            id: guest.id,
            reaction: 'Bounce',
            answer: { id: owner.id, reaction: 'Look', together: 'Bounce' }
        }, () => {});
    try {
        scene.show(objects, '', false);
        show(0);
        const roots = frame.mock.lastCall![0].children;
        const [host, visitor] = objects.map(({ x, z }) => roots.find((root) => root.position.x === x && root.position.z === z)!);
        const position = visitor.position.clone();
        const scale = visitor.scale.clone();
        function expectReleased() {
            expect(visitor.position.distanceTo(position)).toBeLessThan(.00001);
            expect(visitor.scale).toEqual(scale);
        }
        const remove = scene.placeCompanionHome(owner, { left: 'Bed', right: 'Chair', roof: 'Flat', paint: 'Honey' });
        hello();
        show(30);
        expect(host.visible).toBe(true);
        expect(visitor.visible).toBe(true);
        expect(host.position.x).toBeLessThan(owner.x);
        expect(visitor.position.x).toBeGreaterThan(owner.x);
        expect(visitor.position.x).toBeLessThan(owner.x + 1);
        expect(visitor.scale.x).toBeLessThan(scale.x);
        const bounce = visitor.position.y;
        expect(visitor.rotation.z).toBeGreaterThan(.2);
        show(60);
        const bed = host.position.y;
        const chair = visitor.position.y;
        expect.soft(bounce).toBeGreaterThan(chair + .1);
        show(90);
        expect.soft(host.position.y).toBeGreaterThan(bed + .02);
        expect(host.rotation.z).toBeLessThan(-.05);
        show(210);
        expect.soft(host.position.y - bed).toBeCloseTo(.1485);
        expect.soft(visitor.position.y - chair).toBeCloseTo(.1485);
        show(meetingTicks);
        expectReleased();
        hello();
        show(meetingTicks + 60);
        expect(visitor.position.y).toBeCloseTo(chair);
        remove();
        show(meetingTicks + 60);
        expectReleased();
        expect(host.position).toMatchObject({ x: owner.x, y: 0, z: owner.z });
    }
    finally {
        scene.dispose();
    }
});

it('moves four lights and halos to the two closest of twenty homes without darkening distant windows', () => {
    const { scene } = openScene();
    const world = { ...createWorld('homes'), terrain: createTerrain('Blank world', 256, 1) };
    const play = new SoloPlay(world).advance(0, idleInput);
    const cabin = { roof: 'Round', paint: 'Berry', left: 'Lantern', right: 'Empty' } as const;
    function litHomes(x: number) {
        scene.play({ ...play, camera: { ...play.camera, x, z: 0 } }, 0);
        const rendered = frame.mock.lastCall![0];
        const lights = rendered.getObjectsByProperty('type', 'PointLight');
        expect(lights).toHaveLength(4);
        expect(lights.every((light) => light.children.length === 1)).toBe(true);
        const windows = rendered.children.filter((home) =>
            home.children.some((node) =>
                node instanceof THREE.Mesh && node.material instanceof THREE.MeshLambertMaterial &&
                node.material.emissive.getHex() === 0xffae44
            )
        );
        return { homes: lights.map((light) => light.parent!.position.x), windows: windows.length };
    }
    try {
        scene.environment(world.terrain);
        const remove = Array.from({ length: 20 }, (_, i) => scene.placeCompanionHome(createObject(world, 'friend' + i, { x: i * 3, z: 0 }), cabin));
        expect(litHomes(0)).toEqual({ homes: [0, 0, 3, 3], windows: 20 });
        expect(litHomes(57)).toEqual({ homes: [54, 54, 57, 57], windows: 20 });
        remove[19]();
        expect(litHomes(57)).toEqual({ homes: [51, 51, 54, 54], windows: 19 });
    }
    finally {
        scene.dispose();
    }
});

it('keeps roof shadows on the first frame after editing a companion home in play', () => {
    const { graphics, scene } = openScene();
    const world = { ...createWorld('home'), terrain: createTerrain('Blank world', 256, 1) };
    const companion = createObject(world, 'companion', { x: 0, z: 6 });
    const play = new SoloPlay(world).advance(0, idleInput);
    const cabin = { roof: 'Gable', paint: 'Berry', left: 'Empty', right: 'Empty' } as const;
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 3, 6), new THREE.Vector3(0, -1, 0));
    function roof() {
        const surfaces: THREE.Mesh[] = [];
        frame.mock.lastCall![0].traverseVisible((node) => {
            if (node instanceof THREE.Mesh) {
                surfaces.push(node);
            }
        });
        const hit = ray.intersectObjects(surfaces, false)[0];
        expect(hit.point.y).toBeGreaterThan(1);
        return hit.object;
    }
    try {
        graphics.choose('High');
        scene.environment(world.terrain);
        const remove = scene.placeCompanionHome(companion, cabin);
        scene.play(play, 0);
        expect(roof()).toMatchObject({ castShadow: true, receiveShadow: true });

        remove();
        scene.placeCompanionHome(companion, { ...cabin, right: 'Lantern' });
        scene.play(play, 0);
        expect(roof()).toMatchObject({ castShadow: true, receiveShadow: true });
        graphics.choose('Low');
        scene.draw();
        expect(roof()).toMatchObject({ castShadow: false, receiveShadow: false });
    }
    finally {
        scene.dispose();
    }
});

it('moves the sky, fog and shadows by simulation tick and restores fixed light on exit', () => {
    const { graphics, scene } = openScene();
    const base = createTerrain('Grasslands', 256, 3);
    const terrain = { ...base, dayCycleMinutes: 2 as const };
    const play = new SoloPlay({ ...createWorld('time'), terrain }).advance(0, idleInput);
    function sample(seconds: number) {
        scene.play({ ...play, tick: seconds * 60 }, .01);
        const rendered = frame.mock.lastCall![0];
        const sun = rendered.children.find((n) => n instanceof THREE.DirectionalLight)!;
        const ambient = rendered.children.find((n) => n instanceof THREE.HemisphereLight)!;
        return {
            sky: (rendered.background as THREE.Color).getHex(),
            fog: rendered.fog!.color.getHex(),
            color: sun.color.getHex(),
            direction: sun.position.clone().sub(sun.target.position).toArray(),
            intensity: sun.intensity,
            ambient: ambient.intensity
        };
    }
    try {
        for (const quality of ['Low', 'High', 'Ultra'] as const) {
            graphics.choose(quality);
            scene.environment(terrain);
            const day = sample(0);
            const sunset = sample(30);
            const night = sample(60);
            const dawn = sample(90);
            expect(night.sky).toBe(0x172437);
            expect(night.fog).not.toBe(day.fog);
            expect(night.intensity).toBeLessThan(sunset.intensity);
            expect(sunset.intensity).toBeLessThan(day.intensity);
            expect(night.ambient).toBeLessThan(day.ambient);
            expect(sunset.color).not.toBe(day.color);
            expect(dawn.direction).not.toEqual(sunset.direction);
            expect(sample(90)).toEqual(dawn);
            expect(sample(120)).toEqual(day);
            scene.environment({ ...terrain, night: true });
            expect(sample(0)).toEqual(night);
            expect(sample(60)).toEqual(day);
            scene.environment(base);
            expect(sample(60)).toEqual(day);
            scene.environment({ ...base, night: true });
            expect(sample(0)).toEqual(sample(60));
        }
    }
    finally {
        scene.dispose();
    }
});

it('absorbs light with real camera depth and restores air fog at the waterline and inside dry pockets', () => {
    const { graphics, scene } = openScene();
    const terrain = {
        ...createTerrain('Blank world', 256, 1),
        edits: {
            '-1,2,0': 'Water',
            '-1,1,0': 'Water',
            '-1,0,0': 'Water',
            '-1,-1,0': 'Air',
            '-1,-2,0': 'Water'
        } as const
    };
    const frameAtSpawn = new SoloPlay(createWorld('pond')).advance(0, idleInput);
    function view(y: number) {
        scene.play({ ...frameAtSpawn, camera: { ...frameAtSpawn.camera, x: -.25, z: .5, y } }, .01);
        const rendered = frame.mock.lastCall![0];
        const fog = rendered.fog as THREE.FogExp2;
        const sun = rendered.children.find((n) => n instanceof THREE.DirectionalLight)!;
        return {
            fog: fog.color.getHex(),
            density: fog.density,
            sky: (rendered.background as THREE.Color).getHex(),
            intensity: sun.intensity,
            red: sun.color.r
        };
    }
    try {
        scene.environment(terrain);
        for (const quality of ['Low', 'Medium', 'High', 'Ultra'] as const) {
            graphics.choose(quality);
            const dry = view(3), shallow = view(2.5), deep = view(.25);
            expect(shallow.density).toBeGreaterThan(dry.density);
            expect(deep.density).toBeGreaterThan(shallow.density);
            expect(deep.fog).not.toBe(shallow.fog);
            expect(deep.sky).not.toBe(dry.sky);
            expect(deep.intensity).toBeLessThan(shallow.intensity);
            expect(deep.red).toBeLessThan(shallow.red);
            expect(view(.25)).toEqual(deep);
            expect(view(-.5)).toEqual(dry);
            expect(view(-1.5)).toEqual(shallow);
            expect(view(3)).toEqual(dry);
        }
    }
    finally {
        scene.dispose();
    }
});

it('restores top picking and the current shadow quality when surfacing from a streamed pool', () => {
    const { graphics, scene, frames } = openScene();
    graphics.choose('High');
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '0,0,0': 'Water', '0,1,0': 'Water' } as const };
    const start = new SoloPlay(createWorld('dive')).advance(0, idleInput);
    try {
        scene.environment(terrain);
        const dive = { ...start, camera: { ...start.camera, x: .5, z: .5, y: .5 } };
        scene.play(dive, .01);
        while (frames.length) {
            frames.shift()!(0);
        }
        const ground = frame.mock.lastCall![0].children.find((n) => n instanceof TerrainMesh)!;
        const up = new THREE.Raycaster(new THREE.Vector3(.5, .5, .5), new THREE.Vector3(0, 1, 0));
        expect(up.intersectObjects(ground.children)[0]?.point.y).toBe(2);
        const down = new THREE.Raycaster(new THREE.Vector3(.5, 3, .5), new THREE.Vector3(0, -1, 0));
        for (const quality of ['High', 'Low', 'High'] as const) {
            scene.play(dive, .01);
            graphics.choose(quality);
            scene.draw();
            scene.play({ ...start, camera: { ...dive.camera, y: 3 } }, .01);
            const surface = down.intersectObjects(ground.children)[0];
            expect(surface.point.y).toBe(2);
            expect(surface.object.receiveShadow, quality).toBe(quality === 'High');
            expect(surface.object.castShadow).toBe(false);
        }
        scene.play(dive, .01);
        scene.edit({ mode: 'Build', worldId: 'dive' });
        expect(down.intersectObjects(ground.children)[0]?.point.y).toBe(2);
        expect(up.intersectObjects(ground.children)).toHaveLength(0);
    }
    finally {
        scene.dispose();
    }
});

function precipitation() {
    return frame.mock.lastCall![0].children.find((node): node is THREE.InstancedMesh =>
        node instanceof THREE.InstancedMesh && node.visible && node.name === 'Precipitation'
    );
}

function particles() {
    const mesh = precipitation();
    const points: number[][] = [];
    if (!mesh) {
        return points;
    }
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        const [x, y, z] = matrix.elements.slice(12, 15);
        points.push([x, y, z, matrix.elements[0], matrix.elements[5]]);
    }
    return points;
}

it('renders bounded weather in play, synchronized with the clock and clipped by terrain and water', () => {
    const { scene, graphics } = openScene();
    const base = createTerrain('Blank world', 256, 7);
    const start = new SoloPlay(createWorld('weather')).advance(0, idleInput);
    function view(tick: number, y = 4) {
        scene.play({ ...start, tick, camera: { ...start.camera, x: .5, y, z: .5 } }, .01);
        return particles();
    }
    try {
        scene.environment({ ...base, weather: 'Snow', edits: { '0,1,0': 'Water' } });
        let count = 0;
        for (const quality of ['Low', 'Medium', 'High', 'Ultra'] as const) {
            graphics.choose(quality);
            const snow = view(0);
            expect(snow.length).toBeGreaterThan(count);
            count = snow.length;
            expect(snow.every(([, y, , w, h]) => y >= h / 2 && w === h)).toBe(true);
            expect(view(60)).not.toEqual(snow);
            expect(view(0)).toEqual(snow);
            scene.drawPhoto();
            expect(precipitation()?.count).toBe(count);
            expect(view(0, 1.5)).toEqual([]);
        }
        scene.environment({ ...base, weather: 'Rain' });
        const rain = view(60);
        expect(rain.length).toBeGreaterThan(0);
        expect(rain.every(([, y, , w, h]) => y >= h / 2 && h > 5 * w)).toBe(true);
        scene.edit({ mode: 'Build', worldId: 'weather' });
        expect(precipitation()).toBeUndefined();
        scene.environment(base);
        expect(view(60)).toEqual([]);
    }
    finally {
        scene.dispose();
    }
});

it.each(['Snow', 'Rain'] as const)('keeps %s visible through a narrow phone viewport at Low quality', (weather) => {
    const { graphics, scene } = openScene();
    graphics.choose('Low');
    const start = new SoloPlay(createWorld('snow')).advance(0, idleInput);
    const camera = { x: .5, y: 1.6, z: .5, yaw: 0, pitch: 0 };
    const vertical = Math.tan(verticalFovDegrees * Math.PI / 360);
    const horizontal = vertical * 390 / 844;

    try {
        scene.environment({ ...createTerrain('Blank world', 256, 7), weather });
        for (let tick = 0; tick < 720; tick += 12) {
            scene.play({ ...start, camera, tick }, .01);
            const visible = particles().filter(([x, y, z]) => {
                const distance = camera.z - z;
                return Math.abs(x - camera.x) < distance * horizontal && Math.abs(y - camera.y) < distance * vertical;
            }).length;
            expect(visible, weather + ' tick ' + tick).toBeGreaterThanOrEqual(4);
        }
    }
    finally {
        scene.dispose();
    }
});

it('keeps rain and snow out of a raised creation while preserving gaps, movement and rotation', () => {
    const { scene, graphics } = openScene();
    graphics.choose('High');
    const world = createWorld('shelter');
    const grid = Array(4096).fill(0).fill(1, 0, 15).fill(1, 25, 40);
    const roof = { ...createObject(world, 'roof', { x: 0, z: 0 }), height: 4, scale: 2, sketch: { ...world.sketch, grid, depth: 16 } };
    const start = new SoloPlay({ ...world, objects: [roof] }).advance(0, idleInput);
    const pose = { ...start.poses[0], x: 0, y: 4, z: 0, yaw: 0 };
    function drops(poses: typeof start.poses) {
        scene.play({ ...start, poses, camera: { ...start.camera, x: 0, y: 2, z: 0 } }, .01);
        return particles().map(([x, y, z, , height]) => [x, y - height / 2, z]);
    }
    try {
        for (const weather of ['Rain', 'Snow'] as const) {
            scene.environment({ ...createTerrain('Blank world', 256, 1), weather });
            scene.show([roof], '', false);
            const outside = drops([]);
            const through = outside.filter(([x, y, z]) => Math.abs(x) < 1 && y < 4 && Math.abs(z) < 1.6);
            expect(through.length).toBeGreaterThan(0);
            const covered = ([x, y, z]: number[]) => Math.abs(x) > 1 && Math.abs(x) < 4 && Math.abs(z) < 1.6 && y < 4.2;
            expect(outside.some(covered)).toBe(true);
            const under = drops([pose]);
            expect(under.filter(covered)).toHaveLength(0);
            expect(under).toEqual(outside.filter((point) => !covered(point)));
            expect(drops([{ ...pose, yaw: Math.PI / 2 }])).toEqual(outside.filter(([x, y, z]) => !covered([z, y, x])));
            expect(drops([{ ...pose, x: 20 }])).toEqual(outside);
            expect(drops([])).toEqual(outside);
            const panel = {
                id: 'panel',
                name: 'Sliding roof',
                blocks: Array.from({ length: 16 }, (_, z) => Array.from({ length: 15 }, (_, x) => z * 4096 + x)).flat(),
                pivot: 2,
                axis: 'x',
                travel: 10,
                light: '#abcdef',
                locked: false,
                hidden: false,
                ability: 'Manual',
                clip: createClip('Bounce', 'x', 10)
            } as const;
            scene.show([{ ...roof, parts: [panel] }], '', false);
            expect(drops([pose])).toEqual(under);
            const slid = drops([{ ...pose, animations: [{ id: panel.id, start: -30 }] }]);
            expect(slid).toEqual(outside.filter(([x, y, z]) => !(Math.abs(z) < 1.6 && y < 4.2 && x > -2 && x < 4)));
            scene.show([{ ...roof, solid: false }], '', false);
            expect(drops([pose])).toEqual(outside);
        }
    }
    finally {
        scene.dispose();
    }
});

it('does not rescan distant drawings when rain starts', () => {
    const { scene } = openScene();
    const world = createWorld('rain');
    const sketch = createTrout();
    let reads = 0;
    const grid = new Proxy(sketch.grid, {
        get(target, key) {
            if (key === '0') {
                reads++;
            }
            return Reflect.get(target, key);
        }
    });
    const far = { ...createObject(world, 'far', { x: 100, z: 0 }), sketch: { ...sketch, grid } };
    const start = new SoloPlay({ ...world, objects: [far] }).advance(0, idleInput);
    try {
        scene.environment({ ...createTerrain('Blank world', 256, 1), weather: 'Rain' });
        scene.show([far], '', false);
        reads = 0;
        scene.play(start, .01);
        expect(reads).toBe(0);
    }
    finally {
        scene.dispose();
    }
});

it('centres non-pickable markers on the turned, scaled face and releases them on disposal', () => {
    const { scene } = openScene();
    const world = createWorld('shared');
    const item = createObject(world, 'cube', { x: 1, z: 2 });
    const sketch = { ...item.sketch, depth: 1, overrides: { 0: 3 } };
    const cube = { ...item, sketch, turns: 1, scale: 2, height: 4 };
    const face = { id: 'cube', block: 0, face: 5, colour: '#5fffd6' };
    try {
        scene.show([cube], 'cube', false);
        scene.edit({ worldId: world.id, mode: 'Build', item: cube });
        const pick = scene.pick({ x: 400, z: 300 });
        scene.showPointers([face]);
        const rendered = frame.mock.lastCall![0];
        const rings: THREE.Mesh[] = [];
        rendered.traverseVisible((node) => {
            if (node instanceof THREE.Mesh && node.material.color?.getHexString() === '5fffd6') {
                rings.push(node);
            }
        });
        expect(rings).toHaveLength(1);
        const ring = rings[0];
        const center = ring.getWorldPosition(new THREE.Vector3());
        expect(center.x).toBeCloseTo(1.1);
        expect(center.y).toBeCloseTo(4.1);
        expect(center.z).toBeCloseTo(2);
        expect(ring.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(1);
        expect(scene.pick({ x: 400, z: 300 })).toEqual(pick);
        const released = new Set<string>();
        ring.geometry.addEventListener('dispose', () => released.add('shape'));
        if (ring.material instanceof THREE.Material) {
            expect(ring.material.depthTest).toBe(true);
            ring.material.addEventListener('dispose', () => released.add('colour'));
        }
        scene.show([cube], 'cube', { ghosts: [cube.id], invalid: false, isolated: false });
        expect(scene.showPointers([face])).toBe(0);
        scene.show([cube], '', { invalid: false, ghosts: [], isolated: true });
        expect(scene.showPointers([face])).toBe(0);
        scene.show([], '', false);
        expect(scene.showPointers([face])).toBe(0);
        scene.dispose();
        expect(released).toEqual(new Set(['shape', 'colour']));
    }
    finally {
        scene.dispose();
    }
});

it('shows just one shell rock during solo placement on an intact bank and releases it on exit', () => {
    const { scene } = openScene();
    const world = createWorld('bay');
    const item = { ...createObject(world, 'fish', { x: 8, z: 10 }), sketch: createTrout() };
    const preview = { ghosts: [item.id], invalid: false, isolated: false, soloPlacement: true };
    try {
        scene.environment(starterTerrain('Archipelago'));
        scene.show([item], item.id, preview);
        scene.edit({ worldId: world.id, mode: 'Build', purpose: 'placement', item });
        const rendered = frame.mock.lastCall![0];
        const rock = rendered.getObjectByName('Split rock')!;
        expect(rock?.visible).toBe(true);
        expect(rendered.getObjectByName('Curious seal')).toBeUndefined();
        scene.environment(starterTerrain('Archipelago'));
        scene.show([item], item.id, preview);
        expect(rendered.getObjectsByProperty('name', 'Split rock')).toEqual([rock]);
        expect(rock.visible).toBe(true);
        if (!(rock instanceof THREE.InstancedMesh) || !(rock.material instanceof THREE.Material)) {
            throw new Error('Expected a rock with instanced geometry and a shared material');
        }
        const live = new Set(['instances', 'geometry', 'material']);
        rock.addEventListener('dispose', () => expect(live.delete('instances')).toBe(true));
        rock.geometry.addEventListener('dispose', () => expect(live.delete('geometry')).toBe(true));
        rock.material.addEventListener('dispose', () => expect(live.delete('material')).toBe(true));
        scene.show([item], item.id, { ...preview, soloPlacement: false });
        expect(live.size).toBe(0);
        expect(rendered.getObjectByName('Split rock')).toBeUndefined();
        scene.environment(createTerrain('Blank world', 256, 1));
        scene.show([item], item.id, preview);
        expect(rendered.getObjectByName('Split rock')).toBeUndefined();
    }
    finally {
        scene.dispose();
    }
});
