// @vitest-environment happy-dom
import * as THREE from 'three';
import { expect, it, vi } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { displayCreations } from '../../../../apps/fjordfall/src/scene/editing/display-creations.ts';
import { groundPoint, pick, placement } from '../../../../apps/fjordfall/src/scene/editing/scene-picking.ts';
import { edit, focus } from '../../../../apps/fjordfall/src/scene/editing/stage-editor.ts';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import { applyQuality } from '../../../../apps/fjordfall/src/scene/rendering/apply-quality.ts';
import { SceneStage } from '../../../../apps/fjordfall/src/scene/rendering/scene-stage.ts';
import { showPlayPoses } from '../../../../apps/fjordfall/src/scene/rendering/show-play-poses.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { coveWaterLevel } from '../../../../apps/fjordfall/src/world/cove.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement = document.createElement('canvas');
        readonly shadowMap = { enabled: false };
        getPixelRatio() {
            return 1;
        }
        setPixelRatio() {}
        render() {}
        dispose() {}
    }
}));

const fish: WorldObject = {
    ...createObject(createWorld('bay'), 'fish', { x: 11, z: -14 }),
    sketch: createTrout(),
    swim: { mode: 'Free swim', personality: 'Lazy', radius: 4, route: [] }
};

it('uses the real cove pose and only the depth below the waterline to tilt a fin', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    const world = createWorld('bay');
    const swimmer: WorldObject = {
        ...fish,
        sketch: { ...world.sketch, depth: 1, overrides: { 0: 1, 64: 1, 65: 1, 66: 1 } },
        swimDesign: {
            version: 1,
            heading: 'Right',
            fin: { asset: 'striped-fin', revision: '1', face: 0, flip: false, tint: 0xf022ac }
        }
    };
    try {
        displayCreations(stage, [swimmer], { selected: '', preview: false });
        const mesh = stage.objects.get(swimmer.id)!;
        const fin = vi.spyOn(mesh.fin!, 'pose');
        const frame = new SoloPlay({ ...world, objects: [swimmer] }).advance(0, idleInput);
        showPlayPoses(stage, frame, undefined);
        expect(mesh.root.position.y + mesh.bodyHeight).toBeCloseTo(coveWaterLevel - .12);
        expect(fin.mock.lastCall?.[2]).toBeCloseTo(.12);
    }
    finally {
        stage.dispose();
    }
});

it('matches the saved home, ghost and angled tap to the water surface', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    try {
        for (const preview of [false, { ghosts: [fish.id], invalid: false, isolated: false }] as const) {
            displayCreations(stage, [fish], { selected: '', preview });
            const mesh = stage.objects.get(fish.id)!;
            expect(mesh.root.position.y).toBeCloseTo(preview ? coveWaterLevel - mesh.bodyHeight - .12 : coveWaterLevel);
        }
        stage.playing = true;
        stage.camera.position.set(11, 8, -5);
        stage.camera.lookAt(11, coveWaterLevel, -14);
        stage.camera.updateMatrixWorld();
        stage.renderer.domElement.getBoundingClientRect = () => new DOMRect(0, 0, 480, 340);
        const center = { x: 240, z: 170 };
        expect.soft(groundPoint(stage, center)).toEqual({ x: 11, z: -14 });
        expect(placement(stage, center, { pending: fish, grid: false })).toEqual(fish);
    }
    finally {
        stage.dispose();
    }
});

it('keeps the sight line to a submerged fish clear across quality levels', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    try {
        const ray = new THREE.Raycaster(new THREE.Vector3(11, 1, -14), new THREE.Vector3(0, -1, 0), 0, 6);
        for (const level of [0, 1, 2, 3] as const) {
            stage.effects!.configure(level, true, false);
            stage.scene.updateMatrixWorld();
            const blockers: THREE.Mesh[] = [];
            stage.scene.traverseVisible((node) => {
                if (node instanceof THREE.Mesh && !node.material.transparent) {
                    blockers.push(node);
                }
            });
            expect.soft(ray.intersectObjects(blockers, false).length, 'quality ' + level).toBe(0);
        }
    }
    finally {
        stage.dispose();
    }
});

it('applies underwater haze below the channel and clears it after resurfacing', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    try {
        stage.playing = true;
        stage.level = stage.graphics.level;
        stage.camera.position.set(fish.x, 1, fish.z);
        applyQuality(stage, 0);
        const air = stage.daylight.fog.density;
        stage.camera.position.y = coveWaterLevel - 1;
        applyQuality(stage, 0);
        expect(stage.daylight.fog.density).toBeGreaterThan(air);
        stage.camera.position.y = 1;
        applyQuality(stage, 0);
        expect(stage.daylight.fog.density).toBe(air);
    }
    finally {
        stage.dispose();
    }
});

it('keeps portrait boats and the entire swimming area clear of opaque shore scenery', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    try {
        stage.scene.updateMatrixWorld();
        const blockers: THREE.Mesh[] = [];
        stage.scene.traverseVisible((node) => {
            if (node instanceof THREE.Mesh && !node.material.transparent) {
                blockers.push(node);
            }
        });
        const world = { ...createWorld('bay'), sketch: createTrout() };
        const boat = setAbility(createObject(world, 'boat', { x: 11, z: -9 }), 'Float', true);
        const play = new SoloPlay({ ...world, objects: [boat] });
        play.startAtCreation(boat.id);
        const { camera } = play.advance(0, { ...idleInput, aspect: 390 / 844 });
        const origin = new THREE.Vector3(camera.x, camera.y, camera.z);
        const direction = new THREE.Vector3(11, coveWaterLevel, -9).sub(origin);
        const distance = direction.length();
        const ray = new THREE.Raycaster(origin, direction.normalize(), 0, distance);
        expect.soft(ray.intersectObjects(blockers, false).length).toBe(0);
        for (const z of [-8.01, -9, -19, -19.99]) {
            const vertical = new THREE.Raycaster(new THREE.Vector3(11, 1, z), new THREE.Vector3(0, -1, 0), 0, 6);
            expect.soft(vertical.intersectObjects(blockers, false).length, 'shore at ' + z).toBe(0);
        }
    }
    finally {
        stage.dispose();
    }
});

it.each([390 / 844, 1366 / 565])('keeps water placement visible from the bank at aspect %f', (aspect) => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    try {
        stage.camera.aspect = aspect;
        stage.camera.updateProjectionMatrix();
        stage.scene.updateMatrixWorld();
        const blockers: THREE.Mesh[] = [];
        stage.scene.traverseVisible((node) => {
            if (node instanceof THREE.Mesh && !node.material.transparent) {
                blockers.push(node);
            }
        });
        for (const z of [2, -9, -14]) {
            const item = { ...fish, z };
            const preview = { ghosts: [item.id], invalid: z === 2, isolated: false };
            displayCreations(stage, [item], { selected: item.id, preview });
            stage.build.open({ worldId: 'bay', purpose: 'placement', mode: 'Build', item, cove: true, floor: stage.base(item) });
            const origin = stage.build.camera.position;
            const direction = stage.build.center.clone().sub(origin);
            const distance = direction.length();
            const ray = new THREE.Raycaster(origin, direction.normalize(), 0, distance);
            expect.soft(ray.intersectObjects(blockers, false).length, 'at ' + z).toBe(0);
        }
    }
    finally {
        stage.dispose();
    }
});

it('previews swimmer depth, heading and motion without moving the chosen home', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    stage.level = stage.graphics.level;
    const item: WorldObject = {
        ...fish,
        z: -12,
        turns: 1,
        swimDesign: { version: 1, heading: 'Right' },
        swim: { ...fish.swim!, homeDepth: 1.5 }
    };
    const preview = { ghosts: [item.id], invalid: false, isolated: false };
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
        displayCreations(stage, [item], { selected: item.id, preview });
        edit(stage, { worldId: 'bay', purpose: 'placement', mode: 'Build', item });
        const mesh = stage.objects.get(item.id)!;
        const start = mesh.root.position.clone();
        expect.soft(start.y + mesh.bodyHeight).toBeCloseTo(coveWaterLevel - 1.5);
        expect.soft(stage.build.center.y).toBeCloseTo(start.y + mesh.bodyHeight / 2);
        const weights = mesh.pieces[0].surface.mesh.morphTargetInfluences!;
        const rest = weights.slice();
        now.mockReturnValue(350);
        stage.draw();
        expect.soft(weights).not.toEqual(rest);
        expect(mesh.root.position).toEqual(start);
        const arrow = stage.scene.getObjectByName('Placement direction')!;
        expect(arrow.visible).toBe(true);
        expect(arrow.position.z).toBeLessThan(item.z);
        vi.spyOn(stage.reducedMotion, 'matches', 'get').mockReturnValue(true);
        stage.draw();
        expect(weights).toEqual([0, 0, 0]);
        expect(arrow.visible).toBe(true);
        displayCreations(stage, [item], { selected: item.id, preview: false });
        expect(arrow.visible).toBe(false);
        expect(mesh.root.position.y).toBeCloseTo(coveWaterLevel);
    }
    finally {
        vi.restoreAllMocks();
        stage.dispose();
    }
});

it('shows the painted side of a fish on a portrait placement screen near the bridge', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    try {
        stage.camera.aspect = 390 / 630;
        stage.camera.updateProjectionMatrix();
        const item = { ...fish, x: 6.6, z: -10.5 };
        displayCreations(stage, [item], { selected: item.id, preview: { ghosts: [item.id], invalid: false, isolated: false } });
        edit(stage, { worldId: 'portrait', purpose: 'placement', mode: 'Build', item });
        const view = stage.camera.getWorldDirection(new THREE.Vector3());
        expect(Math.abs(view.z)).toBeGreaterThan(.45);
    }
    finally {
        stage.dispose();
    }
});

it('focuses the chosen swimmer past a neighbour without moving either home or replacing a manual view', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    stage.renderer.domElement.getBoundingClientRect = () => new DOMRect(0, 0, 390, 269);
    stage.camera.aspect = 390 / 269;
    const center = { x: 195, z: 134.5 };
    const behind = { ...fish, id: 'other', z: -15 };
    function select(item: WorldObject) {
        displayCreations(stage, [fish, behind], { selected: item.id, preview: false });
        edit(stage, { worldId: 'neighbours', mode: 'Build', item });
    }
    try {
        stage.build.open({ worldId: 'neighbours', mode: 'Build', item: behind, cove: true, floor: stage.base(behind) });
        select(fish);
        expect(pick(stage, center)?.id).toBe(fish.id);
        select(behind);
        expect.soft(pick(stage, center)?.id).toBe(behind.id);
        expect.soft(pick(stage, { x: 195, z: 169 })?.id).toBe(behind.id);
        stage.build.orbit(-stage.lens.rotation.y, .33 - stage.build.angles.elevation, 1);
        expect(pick(stage, center)?.id).toBe(fish.id);
        const position = stage.lens.position.clone();
        select(fish);
        select(behind);
        expect(stage.lens.position.distanceTo(position)).toBeLessThan(1e-8);
        focus(stage, behind);
        expect.soft(pick(stage, center)?.id).toBe(behind.id);
        expect.soft(pick(stage, { x: 195, z: 169 })?.id).toBe(behind.id);
        expect([...stage.objects.values()].map((entry) => entry.root.position.z)).toEqual([-14, -15]);
    }
    finally {
        stage.dispose();
    }
});

it('keeps both the neighbouring house and pine branches out of the selected doorway view', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    const terrain = starterTerrain('Archipelago');
    const world = createWorld('islands');
    const house = {
        ...createObject(world, 'house', { x: 2, z: 9 }),
        sketch: { ...world.sketch, depth: 6, grid: world.sketch.grid.map((_, i) => Number(i % 64 < 26 && i < 27 * 64)) }
    };
    const neighbour = { ...house, id: 'other', x: 1, z: 10.6 };
    try {
        stage.terrain = terrain;
        stage.renderer.domElement.getBoundingClientRect = () => new DOMRect(0, 0, 390, 692);
        stage.camera.aspect = 390 / 692;
        stage.camera.updateProjectionMatrix();
        displayCreations(stage, [house, neighbour], { selected: house.id, preview: false });
        edit(stage, { worldId: world.id, mode: 'Build', item: house });
        expect(pick(stage, { x: 195, z: 346 })?.id).toBe(house.id);
        for (let step = 1; step <= 100; step++) {
            const cell = stage.build.center.clone().lerp(stage.lens.position, step / 100).floor();
            expect(terrainCell(terrain, cell)).toBe('Air');
        }
    }
    finally {
        stage.dispose();
    }
});

it('shows the painted flank after lifting the rear swimmer out of its neighbour’s way', () => {
    const stage = new SceneStage(document.createElement('canvas'), new GraphicsQuality());
    const rear = { ...fish, id: 'rear', z: -15 };
    const workspace = { worldId: 'raised', mode: 'Build' } as const;
    const center = { x: 195, z: 134.5 };
    stage.renderer.domElement.getBoundingClientRect = () => new DOMRect(0, 0, 390, 269);
    stage.camera.aspect = 390 / 269;
    stage.camera.updateProjectionMatrix();
    try {
        displayCreations(stage, [fish, rear], { selected: rear.id, preview: false });
        edit(stage, { ...workspace, item: rear });
        expect(pick(stage, center)?.id).toBe(rear.id);
        stage.build.orbit(0, 0, 1.4);
        const outer = rear.sketch.depth - 1;
        const overrides: Record<number, number> = {};
        rear.sketch.grid.forEach((ink, cell) => {
            if (ink) {
                overrides[outer * AREA + cell] = 1;
            }
        });
        const sketch = { ...rear.sketch, overrides };
        const flyer = setAbility({ ...rear, swim: undefined, height: 4, sketch }, 'Fly', true);
        displayCreations(stage, [fish, flyer], { selected: rear.id, preview: { ghosts: [rear.id], invalid: false, isolated: false } });
        edit(stage, { ...workspace, purpose: 'placement', item: flyer });
        displayCreations(stage, [fish, flyer], { selected: rear.id, preview: false });
        expect(edit(stage, { ...workspace, item: flyer })).toBe('restored');
        const hit = pick(stage, center);
        expect(hit?.id).toBe(rear.id);
        expect(overrides[hit!.block]).toBe(1);
        const distance = stage.camera.position.distanceTo(stage.build.center);
        focus(stage, flyer);
        expect(distance).toBeGreaterThan(stage.camera.position.distanceTo(stage.build.center));
        stage.build.orbit(.4, 0, 1);
        const manual = stage.lens.position.clone();
        edit(stage, { ...workspace, purpose: 'placement', item: flyer });
        edit(stage, { ...workspace, item: flyer });
        expect(stage.lens.position.distanceTo(manual)).toBeLessThan(1e-8);
    }
    finally {
        stage.dispose();
    }
});
