import type { ObjectPart } from '../../parts/part-selection.ts';
import { adjacentCell } from '../extrusion.ts';

interface PartCheck {
    readonly parts: readonly ObjectPart[];
    readonly cells: Uint8Array;
    readonly next: Uint8Array;
    readonly blocked: Set<number>;
}

export function checkPartContacts({ parts, cells, next, blocked }: PartCheck) {
    const unavailable = new Set<number>();
    for (const part of parts) {
        if (part.hidden || part.clip) {
            part.blocks.forEach((block) => unavailable.add(block));
        }
    }
    for (const part of parts) {
        for (const block of [...part.blocks, part.pivot]) {
            if (cells[block] !== next[block]) {
                blocked.add(block);
            }
        }
        if (!blocked.size) {
            const own = new Set(part.blocks);
            const fixed = (block: number) => !!cells[block] && !own.has(block) && !unavailable.has(block);
            for (const piece of mounts(own, part.pivot)) {
                for (const support of lostContacts(piece, fixed, next)) {
                    blocked.add(support);
                }
            }
        }
        if (blocked.size) {
            return 'Choose a different spot to keep ' + part.name + ' in place.';
        }
    }
}

// A joined pair shares one record. Check each piece and any solid hinge independently.
function* mounts(blocks: ReadonlySet<number>, pivot: number) {
    if (blocks.has(pivot)) {
        yield [pivot];
    }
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

function lostContacts(piece: number[], fixed: (block: number) => boolean, next: Uint8Array) {
    const lost: number[] = [];
    for (const block of piece) {
        for (let face = 0; face < 6; face++) {
            const support = adjacentCell(block, face);
            if (fixed(support)) {
                if (next[support]) {
                    return [];
                }
                lost.push(support);
            }
        }
    }
    return lost;
}
