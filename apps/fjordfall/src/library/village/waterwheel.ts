import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { mechanismClip } from '../../parts/mechanism-clip.ts';
import type { ObjectPart } from '../../parts/part-selection.ts';

interface Waterwheel {
    readonly wheel: string[];
    readonly stand: string[];
}
export function computeWaterwheel(): Waterwheel {
    const wheel: string[] = [];
    const stand: string[] = [];
    for (let y = -17; y <= 17; y++) {
        let paddleRow = '';
        let postRow = '';
        for (let x = -17; x <= 17; x++) {
            paddleRow += wheelInk(x, y);
            postRow += postInk(x, y);
        }
        wheel.push(paddleRow);
        stand.push(postRow);
    }
    return { wheel, stand };
}

function postInk(x: number, y: number) {
    if (y > 14 && Math.abs(x) < 10) {
        return y === 15 ? 'C' : 'D';
    }
    if (y >= -2 && Math.abs(x) < 3) {
        return y <= 2 ? 'E' : 'B';
    }
    return ' ';
}

function wheelInk(x: number, y: number) {
    const radius = Math.hypot(x, y);
    const angle = Math.atan2(y, x);
    const spoke = Math.abs(Math.sin(angle * 4)) * radius / 4;
    if (radius < 1.6) {
        return '2';
    }
    if (radius < 3.5) {
        return 'E';
    }
    if (radius < 12) {
        return spoke < 1.2 ? 'B' : ' ';
    }
    if (radius < 15 && spoke < 0.6) {
        return '2';
    }
    if (radius < 15) {
        return radius < 13 ? 'E' : 'B';
    }
    const paddle = Math.abs(Math.sin(angle * 8)) * radius / 8;
    if (radius < 17.4 && paddle < 1.65) {
        return radius < 16 ? 'E' : '4';
    }
    return ' ';
}

export function createPaddleWheel(grid: readonly number[], light: string): ObjectPart {
    const blocks: number[] = [];
    // The first three slices carry the fixed post. The hub meets it on slice four.
    for (let z = 3; z < 9; z++) {
        for (const [cell, ink] of grid.entries()) {
            if (ink) {
                blocks.push(z * AREA + cell);
            }
        }
    }
    const pivot = 3 * AREA + 31 * GRID_SIZE + 31;
    return {
        id: 'paddles',
        name: 'Paddles',
        blocks,
        pivot,
        axis: 'z',
        travel: 0,
        ability: 'Automatic',
        hidden: false,
        locked: false,
        light,
        clip: mechanismClip({ kind: 'Motor', axis: 'z', rpm: 8, backwards: false })
    };
}
