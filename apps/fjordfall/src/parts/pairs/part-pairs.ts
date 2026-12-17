import { AREA, computeVolume, GRID_SIZE } from '../../drawing/extrusion.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeCentralPivot, createPart } from '../part-selection.ts';
import { matchRegions } from './matching-regions.ts';
import { movePair } from './move-pair.ts';

export interface PairSide {
    readonly name: string;
    readonly blocks: readonly number[];
    readonly dx: number;
    readonly dy: number;
    readonly include: boolean;
}
export interface PartPair {
    readonly wheels: boolean;
    readonly left: PairSide;
    readonly right: PairSide;
    readonly joined: boolean;
    readonly name: string;
}

export function findPairs(item: WorldObject): PartPair[] {
    const volume = visibleSurface(computeVolume(item.sketch), item.parts ?? []);
    const taken = new Set(item.parts?.flatMap((part) => part.blocks));
    const grid = new Uint8Array(AREA);
    const front = new Int32Array(AREA);
    volume.cells.forEach((ink, block) => {
        if (ink) {
            grid[block % AREA] = taken.has(block) ? 0 : ink;
            front[block % AREA] = block;
        }
    });
    function side(pixels: readonly number[], name: string): PairSide {
        const blocks: number[] = [];
        for (const pixel of pixels) {
            for (let i = front[pixel]; i >= 0 && volume.cells[i] === grid[pixel] && !taken.has(i); i -= AREA) {
                blocks.push(i);
            }
        }
        blocks.sort((a, b) => a - b);
        return { name, blocks, dx: 0, dy: 0, include: true };
    }
    return matchRegions(grid).map(({ left, right, label }) => ({
        wheels: label === 'wheel',
        left: side(left, 'Left ' + label),
        right: side(right, 'Right ' + label),
        joined: false,
        name: label[0].toUpperCase() + label.slice(1) + 's'
    }));
}

export interface PairDraft {
    readonly item: WorldObject;
    readonly ids: readonly [string, string];
    readonly source?: Drawing;
}

export function computePair({ item, ids, source }: PairDraft, pair: PartPair): WorldObject | string {
    const sides = [pair.left, pair.right].filter((side) => side.include);
    if (!sides.length || sides.some((side) => !side.blocks.length)) {
        return 'Keep at least one part with blocks.';
    }
    const joined = pair.joined && sides.length === 2;
    const names = joined ? [pair.name] : sides.map((side) => side.name);
    if (names.some((name) => !name.trim() || Array.from(name.trim()).length > 48)) {
        return 'Give each part a name up to 48 letters long.';
    }
    const parts = [...item.parts ?? []];
    if (parts.length + names.length > 32) {
        return 'A creation can have up to 32 parts.';
    }
    if (ids[0] === ids[1] || parts.some((part) => ids.includes(part.id))) {
        return 'Reopen Find pairs to create new parts.';
    }
    const next = movePair(item, sides, source);
    if (typeof next === 'string') {
        return next;
    }
    const light = item.light;
    const shifted = sides.map((side) => side.blocks.map((block) => block + side.dx + side.dy * GRID_SIZE));
    if (joined) {
        parts.push(createPart({ id: ids[0], name: pair.name.trim(), blocks: shifted.flat(), light }));
    }
    else {
        for (const [i, side] of sides.entries()) {
            const id = side === pair.left ? ids[0] : ids[1];
            const part = createPart({ id, name: side.name.trim(), blocks: shifted[i], light });
            parts.push(pair.wheels ? { ...part, pivot: computeCentralPivot(part.blocks), axis: 'z' } : part);
        }
    }
    return { ...next, parts };
}
