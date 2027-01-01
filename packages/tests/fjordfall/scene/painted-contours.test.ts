import { MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';

import {
    AREA,
    BLOCK_SIZE,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { SurfaceNets } from '../../../../apps/fjordfall/src/scene/creations/surface-nets.ts';
import { createSurfacePixels, width } from '../../../../apps/fjordfall/src/scene/surface-pixels.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('covers plain violet uniformly edge to edge while retaining timber grain and steel and glass highlights', () => {
    const bytes = createSurfacePixels();
    function tile(row: number) {
        const samples = new Set<string>();
        for (let y = 16 * row; y < 16 * (row + 1); y++) {
            for (let x = 64; x < 80; x++) {
                const offset = (y * width + x) * 4;
                samples.add(bytes.slice(offset, offset + 4).join());
            }
        }
        return samples;
    }
    expect(tile(0)).toEqual(new Set(['171,116,206,255']));
    for (const row of [1, 2, 3]) {
        expect(tile(row).size).toBeGreaterThan(1);
    }
});

it('keeps all four normals on the left wall of a smooth ring facing into the opening', () => {
    const paper = createSketch();
    const grid = paper.grid.map((_, i) => Number(i % GRID_SIZE < 3 && i < 3 * GRID_SIZE && i !== GRID_SIZE + 1));
    const volume = computeVolume({ ...paper, grid, depth: 1 });
    for (const fine of [false, true]) {
        const ring = new SurfaceNets(volume, fine);
        for (const y of [1, 2]) {
            for (const z of [-.5, .5]) {
                const normal = [1, 0, 0];
                ring.round([-.5 * BLOCK_SIZE, y * BLOCK_SIZE, z * BLOCK_SIZE], normal);
                expect.soft(normal[0]).toBeGreaterThan(0);
                expect.soft(Math.hypot(...normal)).toBeCloseTo(1);
            }
        }
    }
});

it('lights a smooth ball along its radius instead of following individual stair steps', () => {
    const overrides: Record<number, number> = {};
    for (let z = 0; z < 16; z++) {
        for (let y = 0; y < 16; y++) {
            for (let x = 0; x < 16; x++) {
                if (Math.hypot(x - 7.5, y - 7.5, z - 7.5) <= 8) {
                    overrides[x + 64 * y + AREA * z] = 5;
                }
            }
        }
    }
    const sketch = { ...createSketch(), depth: 16, overrides };
    const item = createObject(createWorld('bay'), 'ball', { x: 0, z: 0 });
    const material = new MeshLambertMaterial();
    const model = new CreationMesh({ ...item, sketch, surface: 'Smooth' }, material);
    const { position, normal, paintEdge } = model.pieces[0].surface.mesh.geometry.attributes;
    const centre = new Vector3(0, 8 * BLOCK_SIZE, 0);
    expect.soft(Math.max(...Array.from({ length: paintEdge.count }, (_, i) => paintEdge.getX(i)))).toBeLessThan(.8);
    let error = 0;
    let deviation = 0;
    for (let i = 0; i < position.count; i++) {
        const radius = new Vector3().fromBufferAttribute(position, i).sub(centre);
        error += radius.angleTo(new Vector3().fromBufferAttribute(normal, i));
        deviation += Math.abs(radius.length() / BLOCK_SIZE - 8);
    }
    expect.soft(error / position.count).toBeLessThan(3 * Math.PI / 180);
    expect(deviation / position.count).toBeLessThan(.15);
    model.dispose();
    material.dispose();
});
