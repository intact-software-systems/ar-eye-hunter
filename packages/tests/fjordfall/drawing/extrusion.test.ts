import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';

it('preserves holes, islands and hidden removals when depth changes', () => {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Rectangle', ink: 1, points: [0, 130] });
    const ring = { ...sketch, grid, depth: 2 };
    expect(computeVolume(ring).count).toBe(16);
    const carved = { ...ring, overrides: { 4096: 0 } };
    expect(computeVolume({ ...carved, depth: 1 })).toMatchObject({ count: 8, hidden: 1 });
    expect(computeVolume(carved)).toMatchObject({ count: 15, hidden: 0 });
    expect(computeVolume({ ...carved, grid: computeStroke(grid, { tool: 'Pencil', ink: 2, points: [4095] }) }).count).toBe(17);
});
