import type { Drawing } from '../layers/drawing-layers.ts';
import { resolveVisibleLayerBlocks } from '../layers/resolve-visible-layer-blocks.ts';
import { restPose } from '../parts/animation/animation.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { exposedFaces } from './exposed-faces.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    resolveFaceInk,
    type Sketch,
    type Volume
} from './extrusion.ts';
import { fishProfile, type FishProfile } from './forms/fish-profile.ts';
import { roundSketch } from './forms/round-sketch.ts';

export interface SwimmerDesign {
    readonly useMaterial?: boolean;
    readonly flip: boolean;
    readonly rounded: boolean;
    readonly tail: boolean;
    readonly fin: boolean;
    readonly eye: boolean;
}

interface SwimmerPartsInput {
    readonly volume: Volume;
    readonly shape: FishProfile;
    readonly options: SwimmerDesign;
    readonly drawing: Drawing | undefined;
    readonly sketch: Sketch;
}

const partIds = { Tail: 'tail', 'Dorsal fin': 'fin', Eye: 'eye' } as const;

export function suggestSwimmer(item: WorldObject) {
    if (item.parts || item.camera) {
        return;
    }
    const volume = computeVolume(item.sketch);
    const profile = fishProfile(item.sketch, volume);
    if (!profile) {
        return;
    }
    return { ...profile, material: suggestedMaterial(item, volume) };
}

function suggestedMaterial(item: WorldObject, volume: Volume) {
    if (item.material || item.physics) {
        return;
    }
    const counts = { Paint: 0, Steel: 0, Timber: 0, Glass: 0 };
    for (const { i, face } of exposedFaces(volume.cells)) {
        const ink = resolveFaceInk(volume, i, face);
        counts[item.sketch.palette[ink - 1].material]++;
    }
    const most = Math.max(...Object.values(counts));
    if (counts.Steel === most) {
        return 'Metal' as const;
    }
    if (counts.Glass === most) {
        return 'Glass' as const;
    }
    return 'Wood' as const;
}

function makePart(name: keyof typeof partIds, blocks: readonly number[], pivot: number): ObjectPart {
    const tail = name === 'Tail';
    const axis = tail ? 'y' : 'x';
    const part: ObjectPart = {
        id: partIds[name],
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

export function designSwimmer(item: WorldObject, options?: SwimmerDesign, drawing?: Drawing): WorldObject {
    if (!options || item.parts || item.camera) {
        return item;
    }
    if (item.faceDesign || item.swimDesign?.fin) {
        options = { ...options, flip: false, rounded: false };
    }
    const material = options.useMaterial && suggestSwimmer(item)?.material;
    let sketch = options.flip ? mirrorSketch(item.sketch) : item.sketch;
    if (options.rounded && !sketch.faceInks && !sketch.faceFinishes && !Object.keys(sketch.overrides).length) {
        sketch = roundSketch(sketch);
    }

    const volume = computeVolume(sketch);
    const shape = fishProfile(sketch, volume);
    const parts = shape ? computeSwimmerParts({ volume, shape, options, drawing, sketch: item.sketch }) : [];
    return { ...item, sketch, ...(material ? { material } : {}), ...(parts.length ? { parts } : {}) };
}

function mirror(offset: number) {
    return offset + GRID_SIZE - 1 - 2 * (offset % GRID_SIZE);
}

function mirrorSketch(sketch: Sketch): Sketch {
    const grid = sketch.grid.map((_, i) => sketch.grid[mirror(i)]);
    const overrides = Object.fromEntries(
        Object.entries(sketch.overrides).map(([key, value]) => [mirror(Number(key)), value])
    );
    function mirrorFaces<T>(values: Readonly<Record<number, T>>) {
        return Object.fromEntries(
            Object.entries(values).map(([key, ink]) => {
                const address = Number(key);
                const face = address % 6;
                return [mirror(Math.floor(address / 6)) * 6 + (face < 2 ? 1 - face : face), ink];
            })
        );
    }
    return {
        ...sketch,
        grid,
        overrides,
        ...(sketch.faceInks ? { faceInks: mirrorFaces(sketch.faceInks) } : {}),
        ...(sketch.faceFinishes ? { faceFinishes: mirrorFaces(sketch.faceFinishes) } : {})
    };
}

function computeSwimmerParts({ volume, shape, options, drawing, sketch }: SwimmerPartsInput) {
    const tail: number[] = [], fin: number[] = [], column: number[] = [];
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
            column.push(i);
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
        const pivot = nearest(
            tail,
            (i) =>
                GRID_SIZE * Math.abs(i % GRID_SIZE - shape.neck) + Math.abs(Math.floor(i % AREA / GRID_SIZE) - center)
        );
        parts.push(makePart('Tail', tail, pivot));
    }
    if (options.fin && fin.length) {
        const center = shape.fin[Math.floor(shape.fin.length / 2)].x;
        const pivot = nearest(
            fin,
            (i) => Math.abs(i % GRID_SIZE - center) + GRID_SIZE * (shape.base - Math.floor(i % AREA / GRID_SIZE))
        );
        parts.push(makePart('Dorsal fin', fin, pivot));
    }
    if (options.eye && column.length) {
        const pixel = column[0] % AREA;
        const eye = resolveVisibleLayerBlocks({
            drawing,
            sketch,
            column,
            sourcePixel: options.flip ? mirror(pixel) : pixel
        });
        parts.push(makePart('Eye', eye, eye[Math.floor(eye.length / 2)]));
    }
    return parts;
}
