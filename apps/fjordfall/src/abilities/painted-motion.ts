import { AREA, computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import { floodPixels, neighbours } from '../drawing/outline-regions.ts';
import { visibleSurface } from '../drawing/sculpt/block-stroke.ts';
import { createClip } from '../parts/animation.ts';
import { createPart, validateParts } from '../parts/part-selection.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { withGait, withoutGait, withTravelPart, type Gait, type TravelControl } from './travel-design.ts';

export interface PaintedMotion {
    readonly item: WorldObject;
    readonly name: TravelControl | Gait;
    readonly ids: readonly string[];
    readonly forward: number;
    readonly joints: readonly number[];
}

export function paintedSurface(item: WorldObject) {
    const { cells } = visibleSurface(computeVolume(item.sketch), item.parts ?? []);
    const grid = Array<number>(AREA).fill(0);
    cells.forEach((ink, block) => {
        if (ink) {
            grid[block % AREA] = ink;
        }
    });
    return { cells, grid };
}

function wheelPixels(grid: readonly number[], joint: number) {
    const hub = floodPixels([joint], (pixel) => !!grid[pixel] && grid[pixel] === grid[joint]);
    const rim = new Set<number>();
    for (const pixel of hub) {
        for (const neighbour of neighbours(pixel)) {
            if (!grid[neighbour]) {
                return hub;
            }
            if (!hub.has(neighbour)) {
                rim.add(neighbour);
            }
        }
    }
    // Extend a hub into its enclosing tyre only when the entire rim has one colour.
    const [start] = rim;
    if (start === undefined || [...rim].some((pixel) => grid[pixel] !== grid[start])) {
        return hub;
    }
    return floodPixels([joint], (pixel) => hub.has(pixel) || grid[pixel] === grid[start]);
}

// Wings reach outwards, walking legs downwards and crawling legs out below the shell.
interface JointSelection {
    readonly grid: readonly number[];
    readonly name: PaintedMotion['name'];
    readonly joint: number;
    readonly left: boolean;
}

function movingPixels({ grid, name, joint, left }: JointSelection) {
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

export function paintMotion({ item, name, ids, forward, joints }: PaintedMotion): WorldObject | string {
    if (joints.length !== 2 || joints[0] % GRID_SIZE === joints[1] % GRID_SIZE) {
        return 'Mark two different sides of your drawing.';
    }
    if ((item.parts?.length ?? 0) > 30) {
        return 'Free two parts before adding motion.';
    }
    const { cells, grid } = paintedSurface(item);
    const parts = [...item.parts ?? []];
    const positions = joints.toSorted((a, b) => a % GRID_SIZE - b % GRID_SIZE);
    const moving = new Set<number>();
    for (const [index, joint] of positions.entries()) {
        const left = index === 0;
        const pixels = movingPixels({ grid, name, joint, left });
        if (!pixels.size) {
            return 'Pick a painted spot.';
        }
        const blocks: number[] = [];
        const pivots: number[] = [];
        for (const pixel of pixels) {
            if (moving.has(pixel)) {
                return 'The parts overlap. Try separate colours or move the joints farther out.';
            }
            moving.add(pixel);
            for (let block = pixel; block < cells.length; block += AREA) {
                if (cells[block]) {
                    blocks.push(block);
                    if (pixel === joint) {
                        pivots.push(block);
                    }
                }
            }
        }
        const label = name === 'Drive' ? 'wheel' : name === 'Fly' ? 'wing' : 'leg';
        const part = createPart({
            id: ids[index],
            name: (left ? 'Left ' : 'Right ') + label,
            blocks: blocks.sort((a, b) => a - b),
            light: item.light
        });
        const axis = name === 'Fly' ? 'y' : 'z';
        const motion = name === 'Drive' ? 'Spin' : name === 'Fly' ? 'Flap' : 'Swing';
        const clip = createClip(motion, axis, part.travel);
        parts.push({
            ...part,
            pivot: pivots[Math.floor(pivots.length / 2)],
            axis,
            ability: 'Automatic',
            clip: {
                ...clip,
                reverse: name === 'Drive' ? forward === 3 : left,
                speed: name === 'Crawl' ? .5 : 1
            }
        });
    }
    if (grid.every((ink, pixel) => !ink || moving.has(pixel))) {
        return 'Leave some of the body still.';
    }
    const bare = name === 'Fly'
        ? withTravelPart(item, 'wings', undefined)
        : name === 'Drive'
        ? withoutGait(withTravelPart(item, 'wheels', undefined))
        : withGait(item, { kind: name, painted: true });
    const next = { ...bare, forward, parts };
    return validateParts(next)[0] ?? next;
}
