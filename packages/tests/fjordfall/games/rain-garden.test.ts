import { Box3, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { gardenInRain, irrigatedGarden, rainBloom } from '../../../../apps/fjordfall/src/games/rain-garden.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay, type PlayInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { disposeTree } from '../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { computePrecipitation } from '../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
import { RainPath } from '../../../../apps/fjordfall/src/scene/landscape/rain-path.ts';
import { editTerrain, touchesCreation } from '../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, projectedRadius } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';

it('repeats a shower on request and leaves the path back to Singing Cove open through every change', () => {
    const world = instantiate(createWorld('cove'), 'Sandbox');
    expect(world.terrain?.weather).toBe('Showers');
    const play = new SoloPlay(world);
    function walk(count: number, input: Partial<PlayInput>) {
        for (let i = 0; i < count; i++) {
            play.advance(1 / 60, { ...idleInput, ...input });
            expect(play.explorerActivity?.swimming).toBe(false);
        }
        return play.advance(0, idleInput);
    }
    walk(375, { move: 1 });
    walk(1, { lookX: -Math.PI / 2 });
    const garden = walk(75, { move: 1 });
    expect(garden.camera.x).toBeCloseTo(-5);
    expect(computePrecipitation(world.terrain!.weather, garden.tick / 60)).toBe('Clear');
    expect(gardenInRain(garden, 'Clear')).toBe(false);
    expect(gardenInRain(garden, 'Rain')).toBe(true);
    const control = play.effectControl();
    expect(control).toMatchObject({ kind: 'Rain', name: 'Rain cloud', active: false });
    for (let i = 0; i < 2; i++) {
        play.changeEffect(control!.source, true);
        const wet = walk(75, { move: 1 });
        expect(wet.effect?.kind).toBe('Rain');
        expect(gardenInRain(wet, 'Clear')).toBe(true);
        expect(gardenInRain({ ...wet, poses: wet.poses.map((p) => p.id === control!.source ? { ...p, x: 0 } : p) }, 'Clear')).toBe(false);
        expect(wet.camera.x).toBeCloseTo(-10);
        play.changeEffect(control!.source, false);
        expect(walk(75, { move: -1 }).effect).toBeUndefined();
    }
    expect(walk(75, { move: -1 }).camera.x).toBeCloseTo(0);
    walk(1, { lookX: Math.PI / 2 });
    expect(walk(375, { move: -1 }).camera.z).toBeCloseTo(10);
});

it('unfolds the flower trail and crown in rain and closes it without leaving an invisible picking target', () => {
    const path = new RainPath();
    try {
        path.show(false);
        expect(path.crown.visible).toBe(false);
        path.show(true);
        expect(path.crown.visible).toBe(true);
        path.updateMatrixWorld(true);
        const ray = new Raycaster(new Vector3(-4, 1, -15), new Vector3(-1, 0, 0));
        expect(ray.intersectObject(path)).toEqual([]);
        path.show(false);
        expect(path.crown.visible).toBe(false);
    }
    finally {
        disposeTree(path);
    }
});

it('frames the full crown beside the rain cloud while looking down the flower trail', () => {
    const world = instantiate(createWorld('island'), 'Sandbox');
    const play = new SoloPlay(world);
    play.restoreWalk({ x: -5, z: -15, yaw: Math.PI / 2, pitch: -.39, thirdPerson: false });
    const camera = play.advance(0, { ...idleInput, aspect: 844 / 390 }).camera;
    const cloud = computeFootprint(world.objects.find((obj) => obj.worldEffect === 'Rain')!);
    const path = new RainPath();
    try {
        const top = new Box3().setFromObject(path).max.y;
        const offset = { x: rainBloom.x - camera.x, y: top - camera.y, z: rainBloom.z - camera.z };
        expect.soft(frustum({ ...camera, aspect: 844 / 390 }).every((test) => test(offset) > 0)).toBe(true);
        const projectedEdge = .86 * (camera.x - cloud.x + projectedRadius(cloud, 0)) / (camera.x - rainBloom.x);
        expect(Math.abs(cloud.z - camera.z) - projectedRadius(cloud, Math.PI / 2)).toBeGreaterThan(projectedEdge);
    }
    finally {
        disposeTree(path);
    }
});

it('opens the dry flower trail only while a water channel connects to the roots', () => {
    const world = instantiate(createWorld('cove'), 'Sandbox');
    let terrain = world.terrain!;
    expect(irrigatedGarden(terrain)).toBe(false);
    const brush = { mode: 'Paint', radius: 0, material: 'Water' } as const;
    const middle = { x: rainBloom.x + 1, z: rainBloom.z + 1, y: -1 };
    for (let x = middle.x - 1; x <= middle.x + 1; x++) {
        const center = { ...middle, x };
        expect(terrain.edits[[x, -1, middle.z].join(',')]).toBe('Sand');
        expect(touchesCreation(world, { ...brush, center })).toBe(false);
        terrain = editTerrain(terrain, center, brush);
    }
    expect(irrigatedGarden(terrain)).toBe(true);
    const dry = editTerrain(terrain, middle, { ...brush, material: 'Grass' });
    expect(irrigatedGarden(dry)).toBe(false);
    expect(irrigatedGarden(editTerrain(dry, middle, brush))).toBe(true);
});
