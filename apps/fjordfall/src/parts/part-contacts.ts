import { adjacentCell } from '../drawing/extrusion.ts';
import { movesIndependently } from './animation/animation.ts';
import type { ObjectPart } from './part-selection.ts';

export function unsupportedBlocks(parts: readonly ObjectPart[]) {
    const blocked = new Set<number>();
    for (const part of parts) {
        if (part.hidden || movesIndependently(part)) {
            part.blocks.forEach((block) => blocked.add(block));
        }
    }
    return blocked;
}

export function turnContacts(part: ObjectPart, parts: readonly ObjectPart[], cells: Uint8Array) {
    const own = new Set(part.blocks);
    // One hinge cannot keep disconnected pieces attached.
    if (connectedPieces(own).next().value?.length !== own.size) {
        return [];
    }
    const unavailable = unsupportedBlocks(parts);
    return part.blocks.filter((block) => {
        for (let face = 0; face < 6; face++) {
            const contact = adjacentCell(block, face);
            if (cells[contact] && !own.has(contact) && !unavailable.has(contact)) {
                return true;
            }
        }
        return false;
    });
}

export function* connectedPieces(blocks: ReadonlySet<number>) {
    const remaining = new Set(blocks);
    for (const start of remaining) {
        remaining.delete(start);
        const piece = [start];
        for (const block of piece) {
            for (let face = 0; face < 6; face++) {
                const neighbour = adjacentCell(block, face);
                if (remaining.delete(neighbour)) {
                    piece.push(neighbour);
                }
            }
        }
        yield piece;
    }
}
