import {
    AREA,
    createSketch,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { mechanismClip } from '../../parts/mechanism-clip.ts';
import type { FjordLandmark } from '../../scene/landscape/landmarks/fjord-landmarks.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import artwork from './landmark-art.json';

export function createLandmarkDrawing(world: FjordWorld, landmark: FjordLandmark): WorldObject {
    const pattern = artwork[landmark];
    const sketch = { ...createSketch(), grid: toGrid(pattern.rows) };
    const name = landmark.replace(/[A-Z]/g, (letter, index) => index ? ' ' + letter.toLowerCase() : letter);
    const item = { ...createObject({ ...world, sketch }, landmark, { x: 0, z: 6 }), name };
    if (!('rotor' in pattern)) {
        return item;
    }

    // Reserve the entire front slice for the moving blades so the tower stays intact behind them.
    const front = (sketch.depth - 1) * AREA;
    const overrides: Record<number, number> = {};
    const blocks: number[] = [];
    for (const [cell, ink] of toGrid(pattern.rotor).entries()) {
        if (ink !== sketch.grid[cell]) {
            overrides[front + cell] = ink;
        }
        if (ink) {
            blocks.push(front + cell);
        }
    }
    return {
        ...item,
        sketch: { ...sketch, overrides },
        parts: [{
            id: 'rotor',
            name: 'Rotor',
            blocks,
            pivot: front + pattern.axleRow * GRID_SIZE + GRID_SIZE / 2,
            axis: 'z',
            travel: 0,
            ability: 'Automatic',
            hidden: false,
            locked: false,
            light: item.light,
            clip: mechanismClip({ kind: 'Motor', axis: 'z', rpm: 10, backwards: false })
        }]
    };
}

// Front projections of the fjord-landmarks kit, encoded with the sixteen Paint swatches.
function toGrid(rows: readonly string[]) {
    return rows.flatMap((row) => Array.from(row.padEnd(GRID_SIZE), (mark) => ' 123456789ABCDEFG'.indexOf(mark)));
}
