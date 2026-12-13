import { restPose } from '../parts/animation.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { AREA, computeVolume, GRID_SIZE, type Sketch } from './extrusion.ts';
import { fishProfile } from './fish-profile.ts';

export interface SwimmerDesign {
    readonly flip: boolean;
    readonly rounded: boolean;
    readonly tail: boolean;
    readonly fin: boolean;
    readonly eye: boolean;
}

export function suggestSwimmer(item: WorldObject) {
    if (item.parts || item.camera) {
        return;
    }
    return fishProfile(item.sketch, computeVolume(item.sketch));
}

function round(sketch: Sketch) {
    const overrides: Record<number, number> = {};
    const { grid, depth } = sketch;
    for (let i = 0; i < AREA; i++) {
        if (!grid[i]) {
            continue;
        }
        const x = i % GRID_SIZE;
        for (let inset = 1; inset < depth / 2; inset++) {
            if (
                x >= inset && x + inset < GRID_SIZE && grid[i - inset] && grid[i + inset] &&
                grid[i - inset * GRID_SIZE] && grid[i + inset * GRID_SIZE]
            ) {
                continue;
            }
            for (let layer = 0; layer <= Math.floor((depth - 1) / 2) - inset; layer++) {
                overrides[i + layer * AREA] = 0;
                overrides[i + (depth - layer - 1) * AREA] = 0;
            }
            break;
        }
    }
    return { ...sketch, overrides };
}

function makePart(name: string, blocks: number[], pivot: number): ObjectPart {
    const tail = name === 'Tail';
    const axis = tail ? 'y' : 'x';
    const part: ObjectPart = {
        id: tail ? 'tail' : name === 'Eye' ? 'eye' : 'fin',
        name,
        blocks,
        pivot,
        locked: false,
        hidden: false,
        axis,
        travel: 1,
        light: '#ffffff',
        ability: 'Manual'
    };
    if (name === 'Eye') {
        return part;
    }
    return {
        ...part,
        ability: 'Automatic',
        clip: {
            name: tail ? 'Tail beat' : 'Fin sweep',
            duration: 1,
            speed: 1,
            loop: true,
            reverse: false,
            repeat: 1,
            keys: [0, 1, 0, -1, 0].map((s, i) => ({
                ...restPose,
                time: i / 4,
                rotation: tail ? [0, s * 12, 0] : [s * 15, 0, 0]
            }))
        }
    };
}

export function designSwimmer(item: WorldObject, options?: SwimmerDesign): WorldObject {
    let sketch = item.sketch;
    if (!options || item.parts || item.camera) {
        return item;
    }
    if (options.flip) {
        const mirror = (offset: number) => offset + GRID_SIZE - 1 - 2 * (offset % GRID_SIZE);
        const grid = sketch.grid.map((_, i) => sketch.grid[mirror(i)]);
        const overrides = Object.fromEntries(
            Object.entries(sketch.overrides).map(([key, value]) => [mirror(Number(key)), value])
        );
        sketch = { ...sketch, grid, overrides };
    }
    if (options.rounded && !Object.keys(sketch.overrides).length) {
        sketch = round(sketch);
    }
    const volume = computeVolume(sketch);
    const shape = fishProfile(sketch, volume);
    if (!shape) {
        return { ...item, sketch };
    }
    const tail: number[] = [], fin: number[] = [], eye: number[] = [];
    const finColumns = new Set(shape.fin.map((c) => c.x));
    volume.cells.forEach((ink, i) => {
        if (!ink) {
            return;
        }
        const x = i % GRID_SIZE, row = Math.floor(i % AREA / GRID_SIZE);
        if (shape.head === 'Left' ? x >= shape.neck : x <= shape.neck) {
            tail.push(i);
        }
        else if (i % AREA === shape.eye) {
            eye.push(i);
        }
        else if (finColumns.has(x) && row < shape.base) {
            fin.push(i);
        }
    });
    const parts: ObjectPart[] = [];
    const middle = (volume.minZ + volume.maxZ) / 2;
    function nearest(blocks: number[], cost: (i: number) => number) {
        const score = (i: number) => cost(i) + Math.abs(Math.floor(i / AREA) - middle);
        return blocks.reduce((a, b) => score(a) <= score(b) ? a : b);
    }
    if (options.tail && tail.length) {
        const center = (volume.minRow + volume.maxRow) / 2;
        parts.push(
            makePart(
                'Tail',
                tail,
                nearest(
                    tail,
                    (i) =>
                        GRID_SIZE * Math.abs(i % GRID_SIZE - shape.neck) +
                        Math.abs(Math.floor(i % AREA / GRID_SIZE) - center)
                )
            )
        );
    }
    if (options.fin && fin.length) {
        const center = shape.fin[Math.floor(shape.fin.length / 2)].x;
        parts.push(
            makePart(
                'Dorsal fin',
                fin,
                nearest(
                    fin,
                    (i) =>
                        Math.abs(i % GRID_SIZE - center) + GRID_SIZE * (shape.base - Math.floor(i % AREA / GRID_SIZE))
                )
            )
        );
    }
    if (options.eye && eye.length) {
        parts.push(makePart('Eye', eye, eye[Math.floor(eye.length / 2)]));
    }
    return parts.length ? { ...item, sketch, parts } : { ...item, sketch };
}
