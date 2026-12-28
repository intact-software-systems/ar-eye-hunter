import * as THREE from 'three';
import { expect, it } from 'vitest';

import { suggestFace } from '../../../../apps/fjordfall/src/drawing/face/suggest-face.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('bay');

function drawing(width: number, height: number) {
    const grid = world.sketch.grid.map((_, point) => {
        const row = Math.floor(point / 64);
        const column = point % 64;
        return Number(row < height && (column === 0 || (row === height - 1 && column < width)));
    });
    return { ...createObject(world, 'stroke', { x: 0, z: 0 }), sketch: { ...world.sketch, grid, depth: 1 } };
}

it.each([[32, 6], [37, 27], [48, 1]])('keeps the suggested eyes above ground on a %i by %i stroke', (width, height) => {
    const item = drawing(width, height);
    const design = suggestFace(item)!;
    if (height > 1) {
        expect(design.face % 6).toBe(5);
    }
    const material = new THREE.MeshLambertMaterial();
    for (const style of ['Eye', 'Pair'] as const) {
        const entry = new CreationMesh({ ...item, faceDesign: { ...design, style } }, material);
        entry.build();
        const eyes = new THREE.Box3().setFromObject(entry.face!.root, true);
        expect(eyes.min.y).toBeGreaterThan(0);
        entry.dispose();
    }
    material.dispose();
});

it('keeps a chosen painted lid on the bottom row when reopening Face', () => {
    const item = drawing(32, 6);
    const faceDesign = { ...suggestFace(item)!, face: (5 * 64 + 16) * 6 + 5, style: 'Lid' as const };
    expect(suggestFace({ ...item, faceDesign })).toEqual(faceDesign);
});

it('prefers the upper block of a tiny L even when the eye could fit on the ground row', () => {
    expect(suggestFace(drawing(3, 2))?.face).toBe(5);
});

it('leaves room for both eyes and brows on the shaft of a filled boot', () => {
    const boot = drawing(35, 29);
    const grid = boot.sketch.grid.map((_, point) => {
        const row = Math.floor(point / 64);
        return Number(row < 29 && point % 64 < (row < 19 ? 16 : 35));
    });
    const design = suggestFace({ ...boot, sketch: { ...boot.sketch, grid } })!;
    const block = Math.floor(design.face / 6);
    // A pair spans 11.2 blocks at this scale. Keep six supporting blocks either way.
    const column = block % 64;
    expect(column - 6).toBeGreaterThanOrEqual(0);
    expect(column + 6).toBeLessThan(16);
    expect(Math.floor(block / 64)).toBeLessThan(19);
});
