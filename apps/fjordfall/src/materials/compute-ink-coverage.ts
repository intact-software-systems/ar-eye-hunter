import { computeVolume } from '../drawing/extrusion.ts';
import type { WorldObject } from '../world/fjord-world.ts';

interface InkCoverage {
    readonly counts: Map<number, number>;
    readonly protectedInks: ReadonlyMap<number, string>;
}

export function computeInkCoverage(item: WorldObject): InkCoverage {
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
    for (const part of item.parts ?? []) {
        if (!part.locked && !part.hidden) {
            continue;
        }
        for (const block of part.blocks) {
            protectedInks.set(cells[block], part.name);
            for (const ink of faces.get(block) ?? []) {
                protectedInks.set(ink, part.name);
            }
        }
    }
    return { counts, protectedInks };
}
