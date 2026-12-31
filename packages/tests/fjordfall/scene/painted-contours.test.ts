import { MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';

import {
    AREA,
    BLOCK_SIZE,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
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
    const { position, normal } = model.pieces[0].surface.mesh.geometry.attributes;
    const centre = new Vector3(0, 8 * BLOCK_SIZE, 0);
    let error = 0;
    let deviation = 0;
    for (let i = 0; i < position.count; i++) {
        const radius = new Vector3().fromBufferAttribute(position, i).sub(centre);
        error += radius.angleTo(new Vector3().fromBufferAttribute(normal, i));
        deviation += Math.abs(radius.length() / BLOCK_SIZE - 8);
    }
    expect.soft(error / position.count).toBeLessThan(5 * Math.PI / 180);
    expect(deviation / position.count).toBeLessThan(.15);
    model.dispose();
    material.dispose();
});
