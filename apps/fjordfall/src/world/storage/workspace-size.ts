import { type Drawing } from '../../layers/drawing-layers.ts';
import { type WorldObject } from '../fjord-world.ts';
import { FILE_LIMIT } from '../world-file.ts';
import { type WorkspaceSlot, type WorkspaceState } from './workspace-slot.ts';

export const historyLimit = 50;
const encoder = new TextEncoder();
const drawingBytes = new WeakMap<Drawing, number>();

// Drawing history is expendable. Reserve room for both counters before their exact values are assigned at save.
function requiredWorkspace(state: WorkspaceState, worldId: string): WorkspaceSlot {
    const { drawingHistory, ...required } = state;
    return {
        ...required,
        worldId,
        version: 1,
        savedAt: Number.MAX_SAFE_INTEGER,
        revision: Number.MAX_SAFE_INTEGER
    };
}

export function fitsRevisionPreview(
    state: WorkspaceState,
    worldId: string,
    preview: Pick<WorkspaceState, 'placement' | 'selected' | 'pending'>
) {
    return workspaceBytes({
        ...requiredWorkspace(state, worldId),
        mode: 'Build',
        buildTool: 'Move',
        ...preview
    }) <= FILE_LIMIT;
}

export function fitsDraftWorkspace(state: WorkspaceState, worldId: string, draft: WorldObject) {
    const candidate = { ...requiredWorkspace(state, worldId), mode: 'Create' as const, draft };
    // A new placement keeps both the original draft and a movable preview until confirmation.
    const pending: WorkspaceSlot = { ...candidate, mode: 'Build', buildTool: 'Move', placement: 'new', pending: draft };
    const bytes = workspaceBytes(candidate);
    if (bytes <= FILE_LIMIT && (state.editing || workspaceBytes(pending) <= FILE_LIMIT)) {
        return true;
    }
    // Imported drafts may already exceed the placement budget. Allow incremental removal.
    return bytes <= FILE_LIMIT && state.draft?.id === draft.id &&
        workspaceBytes({ ...candidate, draft: state.draft }) > bytes;
}

export function workspaceBytes(slot: WorkspaceSlot) {
    return encoder.encode(JSON.stringify(slot)).length;
}

// History holds immutable sketches. Spend the remaining bytes from the cursor outwards.
export function fitDrawingHistory(slot: WorkspaceSlot): WorkspaceSlot {
    const { drawingHistory, ...base } = slot;
    if (!drawingHistory) {
        return slot;
    }
    const kept = { past: [] as Drawing[], future: [] as Drawing[] };
    let remaining = FILE_LIMIT - workspaceBytes({ ...base, drawingHistory: kept });
    for (let distance = 1; distance <= historyLimit; distance++) {
        for (const side of ['past', 'future'] as const) {
            const sketch = drawingHistory[side].at(-distance);
            if (!sketch || kept[side].length !== distance - 1) {
                continue;
            }
            const bytes = drawingBytes.get(sketch) ?? encoder.encode(JSON.stringify(sketch)).length;
            drawingBytes.set(sketch, bytes);
            const cost = bytes + (distance > 1 ? 1 : 0);
            if (cost <= remaining) {
                kept[side].unshift(sketch);
                remaining -= cost;
            }
        }
    }
    return kept.past.length || kept.future.length ? { ...base, drawingHistory: kept } : base;
}
