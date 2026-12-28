import { computeStroke } from '../../board/stroke.ts';
import { adjacentCell, AREA } from '../../extrusion.ts';
import type { SilhouetteEdit } from './silhouette.ts';

interface Waist {
    readonly across: number;
    readonly centres: readonly number[];
    readonly middle: number;
}

// Adjacent silhouettes only touch where they share a layer.
function ray(depthMasks: Uint16Array, point: number, side: number) {
    const points: number[] = [];
    let previous = point;
    for (let next = adjacentCell(point, side); next >= 0; next = adjacentCell(next, side)) {
        if (!(depthMasks[previous] & depthMasks[next])) {
            break;
        }
        points.push(next);
        previous = next;
    }
    return points;
}

function waist(depthMasks: Uint16Array, point: number, radius: number): Waist {
    const sides = [0, 1, 2, 3].map((side) => ray(depthMasks, point, side));
    const width = sides[0].length + sides[1].length;
    const height = sides[2].length + sides[3].length;
    const across = width <= height ? 0 : 2;
    const along = 2 - across;
    const after = sides[along].slice(0, radius);
    const before = sides[along + 1].slice(0, radius).reverse();
    return { across, centres: [...before, point, ...after], middle: before.length };
}

export function pinchSilhouette(depthMasks: Uint16Array, { points, size }: SilhouetteEdit) {
    const path = computeStroke(Array(AREA).fill(0), { tool: 'Pencil', points, ink: 1 });
    const moved = new Map<number, number>();
    const radius = Math.floor(size / 2);
    for (let point = 0; point < AREA; point++) {
        if (!path[point] || !depthMasks[point]) {
            continue;
        }
        const { across, centres, middle } = waist(depthMasks, point, radius);
        for (const [i, centre] of centres.entries()) {
            const taper = 1 - Math.abs(i - middle) / (radius + 1);
            for (const side of [across, across + 1]) {
                const row = [centre, ...ray(depthMasks, centre, side)];
                for (const [d, from] of row.entries()) {
                    const shift = Math.round(Math.min(.6 * d, radius + 1) * taper);
                    const target = row[d - shift];
                    if (Math.abs(target - from) > Math.abs((moved.get(from) ?? from) - from)) {
                        moved.set(from, target);
                    }
                }
            }
        }
    }
    return moved;
}
