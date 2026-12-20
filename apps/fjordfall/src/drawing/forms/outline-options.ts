import type { Drawing } from '../../layers/drawing-layers.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    type Sketch,
    type Volume
} from '../extrusion.ts';
import type { OutlineRegion } from '../outline-regions.ts';
import {
    computeOutlineVolume,
    type OutlineChoice,
    type OutlineVolume
} from './outline-volume.ts';
import { computeSectionTrim } from './round-sections.ts';
import {
    computeHollowCells,
    computePuffyTrim,
    toTrimmedSketch
} from './shape-presets.ts';
import { softOption } from './soft-option.ts';

export interface OutlineOption {
    readonly profile: OutlineChoice['profile'];
    readonly volume: Volume;
    readonly base: Sketch;
    readonly cutawayRow: number | undefined;
}

export function computeOutlineOptions(
    drawing: Drawing,
    regions: readonly OutlineRegion[],
    choice: OutlineChoice
): readonly OutlineOption[] {
    const body = computeOutlineVolume(drawing, regions, choice);
    const { blocky, solid, shape, owners } = body;
    const filled = computeVolume(solid);
    const base = shape === solid ? filled : computeVolume(shape);
    const options: OutlineOption[] = [
        softOption(shape, computeProfileVolume(body, base, 'Soft'), choice),
        {
            profile: 'Blocky',
            base: blocky,
            volume: blocky === solid ? filled : computeVolume(blocky),
            cutawayRow: undefined
        },
        { profile: 'Solid', base: solid, volume: filled, cutawayRow: undefined }
    ];
    for (const profile of ['Puffy', 'Flat', 'Tube'] as const) {
        const volume = computeProfileVolume(body, base, profile);
        if (!options.some((option) => sameShape(option.volume, volume))) {
            options.push({ profile, volume, base: shape, cutawayRow: undefined });
        }
    }
    if (shape.depth >= 3) {
        const cells = computeHollowCells(base.cells, owners);
        const cutawayRow = computeCutawayRow(base.cells, cells);
        if (cutawayRow !== undefined) {
            const volume = computeVolume({ cells, hidden: base.hidden, faceInks: base.faceInks });
            if (!options.some((option) => sameShape(option.volume, volume))) {
                options.push({ profile: 'Hollow', volume, base: shape, cutawayRow });
            }
        }
    }
    return options;
}

export function toOutlineSketch(option: OutlineOption): Sketch {
    if (option.profile === 'Blocky' || option.profile === 'Solid') {
        return option.base;
    }
    return toTrimmedSketch(option.base, option.volume.cells);
}

function computeProfileVolume(body: OutlineVolume, base: Volume, profile: 'Soft' | 'Flat' | 'Tube' | 'Puffy') {
    if (!body.columns.length) {
        return base;
    }
    const cells = base.cells.slice();
    for (const column of body.columns) {
        const { pixel, span, contactStart, contactEnd } = column;
        const depth = span.end - span.start + 1;
        const trim = profile === 'Puffy'
            ? computePuffyTrim(body.shape.grid, pixel, depth)
            : profile === 'Flat'
            ? Math.floor((depth - 1) / 2)
            : computeSectionTrim(
                column,
                depth,
                profile === 'Tube' ? { kind: 'Tube', width: column.width, diameter: column.diameter } : column.thickness
            );
        const first = Math.min(span.start + trim, contactStart);
        const last = Math.max(profile === 'Flat' ? span.start + trim : span.end - trim, contactEnd);
        for (let z = span.start; z < first; z++) {
            cells[z * AREA + pixel] = 0;
        }
        for (let z = last + 1; z <= span.end; z++) {
            cells[z * AREA + pixel] = 0;
        }
    }
    return computeVolume({ cells, hidden: base.hidden, faceInks: base.faceInks });
}

function sameShape(a: Volume, b: Volume) {
    if (a.count !== b.count || a.maxZ - a.minZ !== b.maxZ - b.minZ) {
        return false;
    }
    // Empty depth margins do not change the centred model.
    const offset = (b.minZ - a.minZ) * AREA;
    for (let i = a.minZ * AREA; i < (a.maxZ + 1) * AREA; i++) {
        if (a.cells[i] !== b.cells[i + offset]) {
            return false;
        }
    }
    return true;
}

function computeCutawayRow(solid: Uint8Array, hollow: Uint8Array) {
    const removed = new Uint16Array(GRID_SIZE);
    for (let i = 0; i < solid.length; i++) {
        if (solid[i] && !hollow[i]) {
            removed[Math.floor(i % AREA / GRID_SIZE)]++;
        }
    }
    const most = Math.max(...removed);
    return most ? removed.indexOf(most) : undefined;
}
