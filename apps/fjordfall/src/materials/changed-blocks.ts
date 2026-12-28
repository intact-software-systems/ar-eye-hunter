import { jsonEquals } from '@shared/repository/state-utils.ts';

import { AREA, type Sketch } from '../drawing/extrusion.ts';
import type { FjordWorld } from '../world/fjord-world.ts';

export type ChangedBlocks = ReadonlyMap<string, 'creation' | ReadonlySet<number>>;

export function computeChangedBlocks(before: FjordWorld, after: FjordWorld): ChangedBlocks {
    const changes = new Map<string, 'creation' | ReadonlySet<number>>();
    const originals = new Map(before.objects.map((item) => [item.id, item.sketch]));
    for (const { id, sketch } of after.objects) {
        const previous = originals.get(id);
        originals.delete(id);
        if (!previous || previous.depth !== sketch.depth) {
            changes.set(id, 'creation');
            continue;
        }
        if (previous === sketch) {
            continue;
        }
        const blocks = computePaintedBlocks(previous, sketch);
        if (previous.grid !== sketch.grid) {
            for (const [column, ink] of sketch.grid.entries()) {
                if (ink === previous.grid[column]) {
                    continue;
                }
                for (let z = 0; z < sketch.depth; z++) {
                    blocks.add(z * AREA + column);
                }
            }
        }
        if (blocks.size) {
            changes.set(id, blocks);
        }
    }
    for (const id of originals.keys()) {
        changes.set(id, 'creation');
    }
    return changes;
}

export function blocksOverlap(local: ChangedBlocks, peer: ChangedBlocks) {
    for (const [id, blocks] of local) {
        const changed = peer.get(id);
        if (!changed) {
            continue;
        }
        if (blocks === 'creation' || changed === 'creation') {
            return true;
        }
        for (const block of blocks) {
            if (changed.has(block)) {
                return true;
            }
        }
    }
    return false;
}

export function computePaintedBlocks(before: Sketch, after: Sketch, limit = Infinity) {
    const changedBlocks = new Set<number>();
    for (const layer of ['overrides', 'faceInks', 'faceFinishes'] as const) {
        if (before[layer] === after[layer]) {
            continue;
        }
        const addresses = new Set([...Object.keys(before[layer] ?? {}), ...Object.keys(after[layer] ?? {})]);
        for (const key of addresses) {
            const address = Number(key);
            if (jsonEquals(before[layer]?.[address], after[layer]?.[address])) {
                continue;
            }
            changedBlocks.add(layer === 'overrides' ? address : Math.floor(address / 6));
            if (changedBlocks.size >= limit) {
                return changedBlocks;
            }
        }
    }
    return changedBlocks;
}
