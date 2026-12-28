import type { Drawing } from '../../layers/drawing-layers.ts';
import { movePair } from '../../parts/pairs/move-pair.ts';
import { findPairs, type PairSide } from '../../parts/pairs/part-pairs.ts';
import { validateParts, type ObjectPart } from '../../parts/part-selection.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { AREA, computeVolume, GRID_SIZE } from '../extrusion.ts';
import { checkPartContacts } from './check-part-contacts.ts';
import { reflect } from './reflected-blocks.ts';
import type { PatchEdit } from './shape-patch.ts';

export function movePatch(item: WorldObject, source: Drawing | undefined, edit: PatchEdit) {
    const { hit, mirror, amount, sideways = 0 } = edit;
    const selected = item.parts?.find((p) => p.blocks.includes(hit.block));
    if (selected) {
        const targets = new Map([[selected, sideways]]);
        if (mirror) {
            const other = reflect(hit.block, 'Width', computeVolume(item.sketch));
            const partner = item.parts?.find((p) => p !== selected && p.blocks.includes(other));
            if (!partner) {
                return 'No matching part here. Uncheck Mirror pair.';
            }
            targets.set(partner, -sideways);
        }
        return moveParts({ item, source, targets, dy: -amount });
    }
    for (const { left, right } of findPairs(item)) {
        const first = left.blocks.includes(hit.block) ? left : right.blocks.includes(hit.block) ? right : undefined;
        if (!first) {
            continue;
        }
        const sides = [{ ...first, dx: sideways, dy: -amount }];
        if (mirror) {
            sides.push({ ...first === left ? right : left, dx: -sideways, dy: -amount });
        }
        return movePair(item, sides, source);
    }
    return 'Pick a part or matching pair. Try Bend for a tip.';
}

interface MovePartsInput {
    readonly item: WorldObject;
    readonly source: Drawing | undefined;
    readonly targets: ReadonlyMap<ObjectPart, number>;
    readonly dy: number;
}

function moveParts({ item, source, targets, dy }: MovePartsInput) {
    const sides: PairSide[] = [];
    const shifts = new Map<ObjectPart, number>();
    for (const [part, dx] of targets) {
        if (part.locked || part.hidden) {
            return 'Unlock or show ' + part.name + ' first.';
        }
        const x = part.pivot % GRID_SIZE + dx;
        const y = Math.floor(part.pivot % AREA / GRID_SIZE) + dy;
        if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
            return 'Keep the pivot inside the grid.';
        }
        shifts.set(part, dx + dy * GRID_SIZE);
        sides.push({ name: part.name, blocks: part.blocks, include: true, dx, dy });
    }
    const parts = item.parts!.filter((part) => !targets.has(part));
    const moved = movePair({ ...item, parts }, sides, source);
    if (typeof moved === 'string') {
        return moved;
    }
    const issue = checkPartContacts({
        parts,
        cells: computeVolume(item.sketch).cells,
        next: computeVolume(moved.sketch).cells,
        blocked: new Set()
    });
    if (issue) {
        return issue;
    }
    const candidate = {
        ...moved,
        parts: item.parts!.map((part) => {
            const delta = shifts.get(part);
            return delta
                ? { ...part, blocks: part.blocks.map((block) => block + delta), pivot: part.pivot + delta }
                : part;
        })
    };
    return validateParts(candidate)[0] ?? candidate;
}
