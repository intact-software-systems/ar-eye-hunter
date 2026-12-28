import { MeshLambertMaterial, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { AREA, BLOCK_SIZE, computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { SurfaceNets } from '../../../../apps/fjordfall/src/scene/creations/surface-nets.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('eases a terrace over several cells while holding the plateau and the occupied face', () => {
    const grid = createSketch().grid.map((_, i) => Number(Math.abs(i % 64 - 32) <= 9 && Math.abs(Math.floor(i / 64) - 32) <= 9));
    const overrides: Record<number, number> = {};
    for (const [i, ink] of grid.entries()) {
        if (ink && i % 64 >= 33) {
            overrides[5 * AREA + i] = 0;
        }
    }
    const volume = computeVolume({ ...createSketch(), grid, depth: 6, overrides });
    const positions = [-5.5, -1.5, -.5, .5, 1.5].flatMap((x) => [x * BLOCK_SIZE, 9 * BLOCK_SIZE, (x > .5 ? 2 : 3) * BLOCK_SIZE]);
    const normals = [0, 1, 2, 3, 4].flatMap(() => [0, 0, 1]);
    new SurfaceNets(volume, true).round(positions, normals);
    expect(normals[3]).toBeGreaterThan(.04);
    expect(positions[8] / BLOCK_SIZE).toBeLessThan(2.94);
    expect(positions[11] / BLOCK_SIZE).toBeGreaterThan(2.78);
    expect(positions[2] / BLOCK_SIZE).toBeCloseTo(3, 1);
});

it('protects a disconnected droplet, the open handle and the painted ring at the picked address', () => {
    const grid = createSketch().grid.map((_, i) => Number(i === 27 * 64 + 32 || Math.max(Math.abs(i % 64 - 32), Math.abs(Math.floor(i / 64) - 32)) === 2));
    const sketch = { ...createSketch(), grid, depth: 1 };
    const item = { ...createObject(createWorld('art'), 'ring', { x: 0, z: 0 }), sketch, surface: 'Smooth' as const };
    const material = new MeshLambertMaterial();
    const entry = new CreationMesh(item, { material, fineCurves: true });
    const { mesh, faces } = entry.pieces[0].surface;
    const cast = (x: number, y: number) => new Raycaster(new Vector3(x * BLOCK_SIZE, y * BLOCK_SIZE, 2), new Vector3(0, 0, -1)).intersectObject(mesh);
    expect(cast(0, 2.5)).toHaveLength(0);
    const hit = cast(2, 2.5)[0];
    expect(faces[Math.floor(hit.faceIndex! / 2)]).toEqual((32 * 64 + 34) * 6 + 5);
    expect(cast(.35, 7.5).length).toBeGreaterThan(0);
    entry.dispose();
    material.dispose();
});

it('keeps flat paint beside an edge bright on the ordinary rounded surface', () => {
    const grid = createSketch().grid.map((_, i) => Number(Math.abs(i % 64 - 32) <= 5 && Math.abs(Math.floor(i / 64) - 32) <= 5));
    const nets = new SurfaceNets(computeVolume({ ...createSketch(), grid, depth: 6 }));
    const normals = [0, 0, 1];
    nets.round([4.5 * BLOCK_SIZE, 5 * BLOCK_SIZE, 3 * BLOCK_SIZE], normals);
    expect(normals[0]).toBeGreaterThan(0);
    expect(normals[0]).toBeLessThan(.11);
    expect(Math.hypot(...normals)).toBeCloseTo(1);
});
