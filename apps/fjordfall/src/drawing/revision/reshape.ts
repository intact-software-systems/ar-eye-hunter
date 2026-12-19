import { type Drawing } from '../../layers/drawing-layers.ts';
import { AREA, type Sketch } from '../extrusion.ts';

// Keep both ends fixed. An odd spare slice belongs to the illustrated (+Z) face.
export function movedBlock(block: number, from: number, to: number) {
    const layer = Math.floor(block / AREA);
    const kept = Math.min(from, to);
    if (layer >= from || layer < Math.floor(kept / 2) || (to === 1 && layer === 0)) {
        return block;
    }
    if (layer >= from - Math.ceil(kept / 2)) {
        return block + (to - from) * AREA;
    }
    return -1;
}

export function reshape(before: Sketch, change: number | Drawing) {
    const depth = typeof change === 'number' ? change : before.depth;
    const grid = typeof change === 'number' ? before.grid : change.grid;
    const overrides: Record<number, number> = {};
    const move = (block: number) => movedBlock(block, before.depth, depth);
    let lost = 0;
    for (const [key, ink] of Object.entries(before.overrides)) {
        const index = Number(key);
        const column = index % AREA;
        const target = move(index);
        if (target < 0 || (before.grid[column] && !grid[column])) {
            lost++;
            continue;
        }
        if (depth === 1 && before.depth > 1 && target < AREA && !ink) {
            const opposite = index === column ? (before.depth - 1) * AREA + column : column;
            if (before.overrides[opposite] ?? before.grid[column]) {
                lost++;
                continue;
            }
        }
        if (target in overrides && overrides[target] !== ink) {
            lost++;
            // Hidden edits from older saves cannot displace the visible face on expansion.
            if (index >= before.depth * AREA) {
                continue;
            }
        }
        overrides[target] = ink;
        if (before.depth === 1 && depth > 1 && index < AREA) {
            overrides[index] = ink;
        }
    }
    const sketch = { ...before, depth, grid, overrides };
    return { sketch, move, lost };
}
