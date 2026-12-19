import type { WorldObject } from '../world/fjord-world.ts';
import { computeSelection, type ObjectPart, type PartTool } from './part-selection.ts';

export function focusTool(object: string, part?: ObjectPart, current?: PartTool): PartTool {
    return {
        object,
        part: part?.id ?? '',
        blocks: part?.hidden ? [] : part?.blocks ?? [],
        isolate: !!part && !part.hidden && !!current?.isolate,
        shape: part?.locked || part?.hidden ? 'Orbit' : current?.shape ?? 'Brush',
        subtract: current?.subtract ?? false
    };
}

export function reconcileTool(item: WorldObject, previous: WorldObject, current?: PartTool) {
    if (!current || current.object !== item.id || previous.id !== item.id) {
        return focusTool(item.id);
    }
    const part = item.parts?.find((entry) => entry.id === current.part);
    const saved = previous.parts?.find((entry) => entry.id === current.part);
    const next = focusTool(item.id, part, current);
    if (current.part === '') {
        return { ...next, blocks: computeSelection(item, { ...next, subtract: false }, current.blocks) };
    }
    if (!part || !saved || part.hidden || part.locked || saved.hidden || saved.locked) {
        return next;
    }
    const draft = new Set(current.blocks);
    const original = new Set(saved.blocks);
    const retained = part.blocks.filter((block) => !original.has(block) || draft.has(block));
    const added = current.blocks.filter((block) => !original.has(block));
    const blocks = computeSelection(item, { ...next, blocks: retained, subtract: false }, added);
    return { ...next, blocks };
}
