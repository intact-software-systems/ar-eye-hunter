import type { Drawing } from '../../layers/drawing-layers.ts';
import { blocksOverlap, computeChangedBlocks } from '../../materials/changed-blocks.ts';
import type { PeerEdit } from '../../multiplayer/publication/room-edits.ts';
import type { WorkspaceTabs } from './workspace-tabs.ts';

function inkGrids(drawing: Drawing) {
    return new Map(drawing.layers?.map((layer) => [layer.id, layer.grid]) ?? [['', drawing.grid]]);
}

function computeChangedPixels(before: Drawing, after: Drawing) {
    const original = inkGrids(before);
    const changed = new Map<string, number[]>();
    for (const [id, grid] of inkGrids(after)) {
        const old = original.get(id);
        if (!old || old === grid) {
            continue;
        }
        const indices: number[] = [];
        for (let index = 0; index < grid.length; index++) {
            if (grid[index] !== old[index]) {
                indices.push(index);
            }
        }
        if (indices.length) {
            changed.set(id, indices);
        }
    }
    return changed;
}

export function observePeerEdit(tabs: WorkspaceTabs, observation: PeerEdit) {
    if (observation === 'gap') {
        for (const edit of [...tabs.drawing.past, ...tabs.drawing.future]) {
            edit.superseded = true;
        }
    }
    else {
        observeDrawing(tabs, observation.before.sketch, observation.after.sketch);
    }

    const { past, future } = tabs.building;
    if (!past.length && !future.length) {
        return;
    }
    const changed = observation === 'gap' ? undefined : computeChangedBlocks(observation.before, observation.after);
    for (const edit of [...past, ...future]) {
        if (edit.blocks?.size && !edit.superseded && (!changed || blocksOverlap(edit.blocks, changed))) {
            edit.superseded = true;
        }
    }
}

// A later stroke can restore the same colour. Value comparison at undo time alone loses that edit.
export function observeDrawing(tabs: WorkspaceTabs, before: Drawing, after: Drawing) {
    if (before === after || (!tabs.drawing.past.length && !tabs.drawing.future.length)) {
        return;
    }
    const changed = computeChangedPixels(before, after);
    if (!changed.size) {
        return;
    }
    for (const edit of [...tabs.drawing.past, ...tabs.drawing.future]) {
        if (edit.superseded) {
            continue;
        }
        const start = inkGrids(edit.sketch), end = inkGrids(edit.expected);
        for (const [id, indices] of changed) {
            const a = start.get(id), b = end.get(id);
            if (indices.some((i) => a?.[i] !== b?.[i])) {
                edit.superseded = true;
                break;
            }
        }
    }
}
