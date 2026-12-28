import { Box3, MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { swimClearance } from '../../../../apps/fjordfall/src/play/swimming/swimming-space.ts';
import { cameraBounds } from '../../../../apps/fjordfall/src/scene/camera/camera-fit.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { transformCollection } from '../../../../apps/fjordfall/src/world/collection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { placementBounds } from '../../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const world = { ...createWorld('home'), sketch: createTrout() };
const fish = createObject(world, 'fish', { x: 2, z: 2 });
it('uses one scale for the rendered fish, placement, camera, swimming and play collisions', () => {
    const block = computeVolume(fish.sketch).cells.findIndex(Boolean);
    const camera = { block, yaw: 0, pitch: 0 };
    const original = new PlayObject({ ...fish, camera });
    const item = { ...fish, camera, scale: 1.5 };
    const resized = new PlayObject(item);
    expect(resized.bounds.width).toBeCloseTo(original.bounds.width * 1.5);
    expect(resized.bounds.children[0].y).toBeCloseTo(original.bounds.children[0].y * 1.5);
    expect(resized.mount![1]).toBeCloseTo(original.mount![1] * 1.5);
    expect(swimClearance(item).radius).toBeCloseTo(swimClearance(fish).radius * 1.5);
    const bounds = placementBounds(item);
    expect(bounds.width).toBeCloseTo(resized.bounds.width);
    expect(bounds.top).toBeCloseTo(resized.bounds.height);
    expect(cameraBounds(item).width).toBeCloseTo(bounds.width);
    const material = new MeshLambertMaterial();
    const mesh = new CreationMesh(item, material);
    mesh.build();
    const size = new Box3().setFromObject(mesh.root).getSize(new Vector3());
    expect(size.x).toBeCloseTo(bounds.width);
    expect(size.y).toBeCloseTo(bounds.top);
    mesh.dispose();
    material.dispose();
});
it('accepts portable sizes, rejects corrupt values and checks collisions at actual scale', () => {
    for (const scale of [.5, 1, 2]) {
        expect(validateWorld({ ...world, objects: [{ ...fish, scale }] })).toEqual([]);
    }
    for (const scale of [0, .49, 2.01]) {
        expect(validateWorld({ ...world, objects: [{ ...fish, scale }] })).not.toEqual([]);
    }
    const other = { ...fish, x: 7, id: 'other' };
    expect(validateWorld({ ...world, objects: [fish, other] })).toEqual([]);
    expect(validateWorld({ ...world, objects: [{ ...fish, scale: 2 }, other] })[0]).toMatch(/overlap/);
});
it('resizes around the anchor including height, route points and individual size ratios', () => {
    const pending = { ...fish, scale: .75 };
    const swim = { mode: 'Follow path' as const, personality: 'Shy' as const, radius: 3, route: [{ x: 7, z: 3, depth: .4 }] };
    const companion = { ...fish, id: 'b', height: 1, x: 6, swim };
    const proposal = transformCollection({ pending, companions: [companion] }, { ...pending, scale: 1.5, turns: 1 });
    expect(proposal.pending).toMatchObject({ x: 2, z: 2, scale: 1.5 });
    expect(proposal.companions).toMatchObject([{ x: 2, z: -6, height: 2, scale: 2, swim: { route: [{ x: 4, z: -8, depth: .4 }] } }]);
    expect(proposal.companions![0].sketch).toBe(fish.sketch);
});
