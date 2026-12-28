import * as THREE from 'three';
import { expect, it } from 'vitest';

import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay, type PlayInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { resolveHabitat } from '../../../../apps/fjordfall/src/scene/wildlife/resolve-habitat.ts';
import { editTerrain } from '../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { createTerrainFitCheck } from '../../../../apps/fjordfall/src/world/release/create-terrain-fit-check.ts';

const island = instantiate(createWorld('isles'), 'Sandbox');
const terrain = island.terrain!;
function advance(play: SoloPlay, count: number, input: Partial<PlayInput>) {
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < count; i++) {
        frame = play.advance(1 / 60, { ...idleInput, ...input });
    }
    return frame;
}

it('swims east from the harbour, signals the way back and returns to the same spawn', () => {
    const play = new SoloPlay(island);
    advance(play, 1, { lookX: Math.PI / 2 });
    expect(advance(play, 120, { move: 1 }).prompt).toBe('Interact with Harbour light');
    expect(advance(play, 1, { interact: true }).message).toContain('Puffin Spires');
    advance(play, 150, { move: 1 });
    expect(play.explorerActivity?.swimming).toBe(true);
    expect(advance(play, 60, { move: 1 }).prompt).toBe('Interact with Puffin Spires');
    expect(advance(play, 1, { interact: true }).message).toContain('Harbour light');
    advance(play, 105, { move: 1 });
    expect(play.explorerActivity?.swimming).toBe(false);
    expect(play.walkingView()?.x).toBeCloseTo(29);
    expect(play.resetPoint()).toEqual({ x: 0, z: 10 });
    advance(play, 1, { lookX: Math.PI });
    advance(play, 435, { move: 1 });
    expect(play.walkingView()?.x).toBeCloseTo(0);
});

it('offers a flat building plot and a westbound glider above the water without changing the saved design', () => {
    const plot = createTerrainFitCheck(terrain, 'Land');
    expect(plot({ x: 30, z: 14, width: 5, depth: 4, yaw: 0 })).toBe(true);
    const play = new SoloPlay(island);
    advance(play, 375, { strafe: 1 });
    advance(play, 1, { lookX: Math.PI });
    expect(advance(play, 20, { move: 1 }).prompt).toContain('Cliff glider');
    expect(advance(play, 1, { interact: true }).occupied).toBe('cliff-glider');
    const overSea = advance(play, 120, { move: 1, lift: 1 });
    const glider = overSea.poses.find((p) => p.id === overSea.occupied)!;
    expect(glider.x).toBeLessThan(20);
    expect(glider.y).toBeGreaterThan(3);
    expect(island.objects.find((item) => item.id === glider.id)?.x).toBe(25);
});

it('finds a snow-capped puffin perch on approach and yields to a new obstruction', () => {
    const play = new SoloPlay(island);
    advance(play, 270, { strafe: 1 });
    const frame = advance(play, 1, { lookX: Math.PI / 2 });
    const survey = { terrain, frame, flowers: [] };
    const site = resolveHabitat(survey, false);
    expect(site?.kind).toBe('Puffin');
    const { x, y, z } = site!;
    const top = { x: x - frame.camera.x, y: y + 1 - frame.camera.y, z: z - frame.camera.z };
    expect(frustum({ ...frame.camera, aspect: 390 / 844 }).every((plane) => plane(top) > 0)).toBe(true);
    const perch = { x: Math.floor(x), z: Math.floor(z), y };
    expect(terrainCell(terrain, { ...perch, y: y - 1 })).toBe('Snow');
    const blocked = editTerrain(terrain, { ...perch, x: perch.x - 1, y: y + 1 }, { mode: 'Place', material: 'Wood', radius: 0 });
    expect(resolveHabitat({ ...survey, terrain: blocked }, false)).not.toEqual(site);
});

it('keeps the perched bird visible through the arch from the start of the swim', () => {
    const play = new SoloPlay(island);
    play.restoreWalk({ x: 14, z: 10, yaw: -Math.PI / 2, pitch: -.25, thirdPerson: false });
    const frame = play.advance(1 / 60, idleInput);
    const site = resolveHabitat({ terrain, frame, flowers: [] }, false)!;
    const arch = island.objects.find((item) => item.id === 'puffin-spires')!;
    const paint = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(arch, paint);
    try {
        mesh.root.position.set(arch.x, 0, arch.z);
        mesh.root.rotation.y = arch.turns * Math.PI / 2;
        mesh.build();
        const eye = new THREE.Vector3().copy(frame.camera);
        const direction = new THREE.Vector3(site.x, site.y + .45, site.z).sub(eye).normalize();
        expect(new THREE.Raycaster(eye, direction).intersectObject(mesh.root)).toHaveLength(0);
    }
    finally {
        mesh.dispose();
        paint.dispose();
    }
});
