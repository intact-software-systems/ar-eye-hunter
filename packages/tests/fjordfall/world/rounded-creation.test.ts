import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { openStudio } from './open-studio.ts';

const paper = createSketch();
const grid = paper.grid.map<number>((_, i) => Math.hypot(i % 64 - 20, Math.floor(i / 64) - 20) < 10 ? 5 : 0);

it('shows an automatically rounded body smooth and keeps that surface when repainting', async () => {
    const studio = await openStudio();
    studio.paint({ ...paper, grid });
    studio.create();
    expect(studio.selection?.surface).toBe('Smooth');
    expect(studio.selection?.sketch.grid).toEqual(grid);
    studio.mode('Draw');
    studio.paint({ ...paper, grid: grid.with(20 * 65, 2) });
    studio.create();
    expect(studio.snapshot().revision?.after.surface).toBe('Smooth');
    await studio.resolveRevision('update');
    expect(studio.selection?.surface).toBe('Smooth');

    const { surface, ...blocky } = studio.selection!;
    studio.update(blocky);
    studio.mode('Draw');
    studio.paint({ ...paper, grid });
    studio.create();
    expect(studio.snapshot().revision?.after).toEqual({ ...blocky, sketch: { ...blocky.sketch, grid } });
    await studio.dispose();
});

it('preserves the crisp edges of a filled square', async () => {
    const studio = await openStudio();
    studio.paint({ ...paper, grid: grid.map((_, i) => i % 64 < 20 && i < 20 * 64 ? 5 : 0) });
    studio.create();
    expect(studio.selection!.surface).toBeUndefined();
    await studio.dispose();
});
