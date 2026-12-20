import {
    adjacentCell,
    AREA,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { canAdjustOutlineDepth } from '../../drawing/forms/outline-volume.ts';
import { neighbours } from '../../drawing/outline-regions.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { nearestContact } from '../assembly/attachment-pivot.ts';
import { matchRegions } from './match-regions.ts';
import type { PairSide, PartPair } from './part-pairs.ts';

type Side = 'Left' | 'Right';

interface Support {
    readonly cells: Uint8Array;
    readonly taken: ReadonlySet<number>;
}

function findRoot({ cells, taken }: Support, blocks: readonly number[], side: Side) {
    const wing = new Set(blocks);
    const contacts = blocks.filter((block) => {
        const support = adjacentCell(block, side === 'Left' ? 1 : 0);
        return cells[block] && cells[support] && !wing.has(support) && !taken.has(support);
    });
    return contacts.length ? nearestContact(contacts) : undefined;
}

export interface WingPair extends PartPair {
    readonly roots: readonly [number, number];
}

export function suggestWings(item: WorldObject, source: Drawing | undefined): WingPair | undefined {
    // Only a single owner per column survives rounding and depth changes unambiguously.
    if (
        !source?.layers || !canAdjustOutlineDepth(source) || source.grid.some((ink, i) => ink !== item.sketch.grid[i])
    ) {
        return;
    }
    const { cells, minX, maxX } = computeVolume(item.sketch);
    const taken = new Set(item.parts?.flatMap((part) => part.blocks));
    for (const layer of source.layers) {
        const silhouette = Uint8Array.from(layer.grid, (ink) => Number(!!ink));
        for (const match of matchRegions(silhouette)) {
            const left = select(match.left, 'Left', silhouette);
            const right = select(match.right, 'Right', silhouette);
            if (left && right) {
                return {
                    name: 'Wings',
                    left: left.part,
                    right: right.part,
                    roots: [left.root, right.root],
                    wheels: false,
                    joined: false
                };
            }
        }
    }

    function select(pixels: readonly number[], side: Side, silhouette: Uint8Array) {
        const edge = side === 'Left' ? minX : maxX;
        if (!pixels.some((pixel) => pixel % GRID_SIZE === edge)) {
            return;
        }
        // The matcher can offer a cropped band for ears or wheels. Only take a complete island.
        const island = new Set(pixels);
        const blocks: number[] = [];
        for (const pixel of pixels) {
            if (neighbours(pixel).some((next) => silhouette[next] && !island.has(next))) {
                return;
            }
            const start = blocks.length;
            for (let block = pixel; block < cells.length; block += AREA) {
                if (cells[block]) {
                    if (taken.has(block)) {
                        return;
                    }
                    blocks.push(block);
                }
            }
            if (blocks.length === start) {
                return;
            }
        }
        blocks.sort((a, b) => a - b);
        const root = findRoot({ cells, taken }, blocks, side);
        if (root !== undefined) {
            const part: PairSide = { name: side + ' wing', blocks, dx: 0, dy: 0, include: true };
            return { part, root };
        }
    }
}
