import { computeVolume } from '../drawing/extrusion.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { computeFinishOwners, resolveLockedLayer } from './finishes/finish-area.ts';

interface InkCoverage {
    readonly counts: Map<number, number>;
    readonly protectedInks: ReadonlyMap<number, string>;
}

export function computeInkCoverage(item: WorldObject, source: Drawing | undefined): InkCoverage {
    const { cells } = computeVolume(item.sketch);
    const counts = new Map<number, number>();
    for (const ink of cells) {
        if (ink) {
            counts.set(ink, (counts.get(ink) ?? 0) + 1);
        }
    }
    const faces = new Map<number, Set<number>>();
    for (const [key, ink] of Object.entries(item.sketch.faceInks ?? {})) {
        const block = Math.floor(Number(key) / 6);
        if (ink === cells[block]) {
            continue;
        }
        const extra = faces.get(block) ?? new Set<number>();
        if (!extra.has(ink)) {
            counts.set(ink, (counts.get(ink) ?? 0) + 1);
        }
        extra.add(ink);
        faces.set(block, extra);
    }
    const protectedInks = new Map<number, string>();
    function protect(block: number, name: string) {
        protectedInks.set(cells[block], name);
        for (const ink of faces.get(block) ?? []) {
            protectedInks.set(ink, name);
        }
    }
    const locked = resolveLockedLayer(source);
    if (locked) {
        const owners = computeFinishOwners(source, item, cells);
        if (owners) {
            owners.forEach((layer, block) => {
                if (layer?.locked) {
                    protect(block, layer.name);
                }
            });
        }
        else {
            // A reshaped draft cannot safely attribute any used ink to an unlocked layer.
            for (const ink of counts.keys()) {
                protectedInks.set(ink, locked.name);
            }
        }
    }
    for (const part of item.parts ?? []) {
        if (!part.locked && !part.hidden) {
            continue;
        }
        for (const block of part.blocks) {
            protect(block, part.name);
        }
    }
    return { counts, protectedInks };
}
