import { AREA, computeVolume, GRID_SIZE, type Sketch } from '../drawing/extrusion.ts';
import { sameFaces } from '../materials/face-paint.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { validateAnimation, type AnimationClip, type Axis, type PartPose } from './animation.ts';
import { turnContacts } from './part-contacts.ts';
import { computeFaceMask, computeMask, type FacePoint, type SelectionStroke } from './selection-mask.ts';

export const clipAbilities = ['Manual', 'Automatic', 'Interact', 'Touch', 'Approach', 'Light up'] as const;
export const partAbilities = [...clipAbilities, 'Follow turns'] as const;
export interface ObjectPart {
    readonly whole?: true;
    readonly id: string;
    readonly name: string;
    readonly blocks: readonly number[];
    readonly locked: boolean;
    readonly hidden: boolean;
    readonly pivot: number;
    readonly axis: Axis;
    readonly travel: number;
    readonly light: string;
    readonly ability: typeof partAbilities[number];
    readonly clip?: AnimationClip;
}
export function createPart(input: Pick<ObjectPart, 'id' | 'name' | 'blocks' | 'light'>): ObjectPart {
    return {
        ...input,
        pivot: input.blocks[Math.floor(input.blocks.length / 2)],
        locked: false,
        hidden: false,
        ability: 'Manual',
        axis: 'y',
        travel: 3
    };
}

// A pivot is a grid address. A wheel can spin around an empty hub.
export function computeCentralPivot(blocks: readonly number[]): number {
    let left = Infinity, right = -Infinity;
    let top = Infinity, bottom = -Infinity;
    let back = Infinity, front = -Infinity;
    for (const block of blocks) {
        const x = block % GRID_SIZE;
        const y = Math.floor(block % AREA / GRID_SIZE);
        const z = Math.floor(block / AREA);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        back = Math.min(back, z);
        front = Math.max(front, z);
    }
    const column = Math.floor((left + right) / 2);
    const row = Math.floor((top + bottom) / 2);
    const layer = Math.floor((back + front) / 2);
    return column + row * GRID_SIZE + layer * AREA;
}

export interface PartTool {
    readonly object: string;
    readonly part: string;
    readonly blocks: readonly number[];
    readonly isolate: boolean;
    readonly animating?: true;
    readonly turnPreview?: { readonly pivot: number | undefined; };
    readonly gesture?:
        | {
            readonly kind: 'Path';
            readonly points: readonly { readonly ground: GroundPoint; readonly left: number; readonly top: number; }[];
        }
        | { readonly kind: 'Record'; readonly clip?: AnimationClip; readonly axis?: Axis; }
        | {
            readonly kind: 'Pivot';
            readonly hit?: { block: number; x: number; y: number; };
        };
    readonly pose?: PartPose;
    readonly subtract: boolean;
    readonly shape: SelectionStroke['tool'] | 'Orbit';
}
export function validateParts(item: WorldObject): string[] {
    const issues: string[] = [];
    if (!item.parts) {
        return issues;
    }
    const cells = computeVolume(item.sketch).cells;
    if (item.parts.filter((part) => part.whole).length > 1) {
        issues.push('Choose one whole creation animation.');
    }
    const used = new Set<number>();
    const ids = new Set<string>();
    for (const part of item.parts) {
        if (ids.has(part.id)) {
            issues.push('Part IDs must be unique.');
        }
        ids.add(part.id);
        if (
            part.whole &&
            (!part.clip || part.hidden || part.locked || part.blocks.length || part.ability === 'Light up')
        ) {
            issues.push('Whole creation motion needs a clip and cannot own blocks.');
        }
        if (part.blocks.some((block) => !cells[block])) {
            issues.push('A part includes empty blocks.');
        }
        if (part.blocks.some((block) => used.has(block))) {
            issues.push('A block can belong to only one part.');
        }
        for (const block of part.blocks) {
            used.add(block);
        }
        issues.push(...validateAnimation(part));
        if (part.ability === 'Follow turns' && !turnContacts(part, item.parts, cells).includes(part.pivot)) {
            issues.push('Pick a pivot on one connected piece where it touches a fixed block.');
        }
    }
    return issues;
}

export function computeSketchEdit(item: WorldObject, sketch: Sketch): WorldObject | undefined {
    if (!item.parts) {
        return { ...item, sketch };
    }
    const before = computeVolume(item.sketch).cells;
    const after = computeVolume(sketch).cells;
    const parts: ObjectPart[] = [];
    for (const part of item.parts) {
        if (
            (part.locked || part.hidden) &&
            part.blocks.some((block) =>
                before[block] !== after[block] || !sameFaces({ before: item.sketch, after: sketch, block })
            )
        ) {
            return;
        }
        const blocks = part.blocks.filter((block) => after[block]);
        if (part.whole || blocks.length) {
            parts.push({ ...part, blocks });
        }
    }
    const { parts: removed, ...rest } = item;
    return parts.length ? { ...rest, sketch, parts } : { ...rest, sketch };
}

export function computeCellSelection(item: WorldObject, tool: PartTool, block: number) {
    return computeSelection(item, tool, [block]);
}
export function computeColumnSelection(item: WorldObject, tool: PartTool, stroke: SelectionStroke) {
    const mask = computeMask(stroke);
    const blocks: number[] = [];
    for (let i = 0; i < item.sketch.depth * AREA; i++) {
        if (mask[i % AREA]) {
            blocks.push(i);
        }
    }
    return computeSelection(item, tool, blocks);
}

export function computeSelection(item: WorldObject, tool: PartTool, blocks: readonly number[]) {
    const selected = new Set(tool.blocks);
    const cells = computeVolume(item.sketch).cells;
    for (const part of item.parts ?? []) {
        if (part.id !== tool.part || part.locked || part.hidden) {
            for (const block of part.blocks) {
                cells[block] = 0;
            }
        }
    }
    for (const block of blocks) {
        if (!cells[block]) {
            continue;
        }
        if (tool.subtract) {
            selected.delete(block);
        }
        else {
            selected.add(block);
        }
    }
    return [...selected].sort((a, b) => a - b);
}

export function computeFaceSelection(item: WorldObject, tool: PartTool, hits: readonly FacePoint[]) {
    if (!hits.length || tool.shape === 'Orbit') {
        return tool.blocks;
    }
    const { block } = hits[0];
    if (hits.length === 1) {
        return computeCellSelection(item, tool, block);
    }
    return computeSelection(item, tool, computeFaceMask(tool.shape, hits));
}
