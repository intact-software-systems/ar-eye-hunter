import { GRID_SIZE } from '../../drawing/extrusion.ts';
import { floodPixels } from '../../drawing/outline-regions.ts';
import type { PaintedMotion } from './painted-motion.ts';
import { wheelPixels } from './wheel-pixels.ts';

// Wings reach outwards, walking legs downwards and crawling legs out below the shell.
interface JointSelection {
    readonly grid: readonly number[];
    readonly name: PaintedMotion['name'];
    readonly joint: number;
    readonly left: boolean;
}

export function movingPixels({ grid, name, joint, left }: JointSelection) {
    if (name === 'Drive') {
        return wheelPixels(grid, joint);
    }
    const column = joint % GRID_SIZE;
    const row = Math.floor(joint / GRID_SIZE);
    return floodPixels([joint], (pixel) => {
        if (!grid[pixel]) {
            return false;
        }
        if (name === 'Fly' || name === 'Crawl') {
            const outside = left ? pixel % GRID_SIZE <= column : pixel % GRID_SIZE >= column;
            return outside && (name === 'Fly' || Math.floor(pixel / GRID_SIZE) >= row);
        }
        return Math.floor(pixel / GRID_SIZE) >= row;
    });
}
