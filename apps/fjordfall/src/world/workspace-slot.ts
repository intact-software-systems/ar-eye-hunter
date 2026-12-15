import Ajv from 'ajv';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { mirrorAxes, shapes, type Brush } from '../drawing/block-stroke.ts';
import { palette } from '../drawing/palette.ts';
import { tools, type Stroke } from '../drawing/stroke.ts';
import { validDrawing, type Drawing } from '../layers/drawing-layers.ts';
import { moveSource, placementWorld } from './collection.ts';
import {
    placeObject,
    type FjordWorld,
    type PlacementKind,
    type WorldObject
} from './fjord-world.ts';
import {
    drawing,
    record,
    worldObject
} from './is-world-shape.ts';
import {
    buildTools,
    type BuildTool,
    type StudioMode
} from './studio-view.ts';
import { FILE_LIMIT, inspectWorld } from './world-file.ts';

export interface WorldPortal {
    readonly object: string;
    readonly world: string;
}
export const historyLimit = 50;
export interface WorkspaceState {
    readonly drawingHistory?: { readonly past: readonly Drawing[]; readonly future: readonly Drawing[]; };
    readonly portals?: readonly WorldPortal[];
    readonly mode: Exclude<StudioMode, 'Play'>;
    readonly brush?: Omit<Brush, 'strength'> & { readonly strength?: number; };
    readonly drawInk: number;
    readonly drawTool: Stroke['tool'];
    readonly createInk: number;
    readonly createTool: BuildTool;
    readonly draft: WorldObject | null;
    readonly draftSource: Drawing | null;
    readonly editing?: WorldObject;
    readonly parked?: {
        readonly draft: WorldObject;
        readonly draftSource: Drawing;
        readonly ink: number;
        readonly tool: BuildTool;
    };
    readonly buildInk: number;
    readonly buildTool: BuildTool;
    readonly selected: string;
    readonly pending: WorldObject | null;
    readonly companions?: readonly WorldObject[];
    readonly placement: PlacementKind;
}

export interface WorkspaceSlot extends WorkspaceState {
    readonly version: 1;
    readonly worldId: string;
    readonly savedAt: number;
    readonly revision: number;
}

const ink = { type: 'integer', minimum: 1, maximum: palette.length };
const object = { anyOf: [worldObject, { type: 'null' }] };
const revision = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const stack = { type: 'array', items: drawing, maxItems: historyLimit };
const valid = new Ajv({ strict: true }).compile<WorkspaceSlot>(record({
    version: { const: 1 },
    worldId: { type: 'string', maxLength: 64 },
    savedAt: revision,
    revision,
    mode: { enum: ['Draw', 'Create', 'Build'] },
    drawInk: ink,
    drawTool: { enum: tools },
    createInk: ink,
    createTool: { enum: buildTools },
    draft: object,
    draftSource: { anyOf: [drawing, { type: 'null' }] },
    buildInk: ink,
    buildTool: { enum: buildTools },
    selected: { type: 'string', maxLength: 64 },
    pending: object,
    placement: { enum: ['new', 'copy', 'move'] }
}, {
    drawingHistory: record({ past: stack, future: stack }),
    portals: {
        type: 'array',
        maxItems: 64,
        items: record({
            object: { type: 'string', minLength: 1, maxLength: 64 },
            world: { type: 'string', minLength: 1, maxLength: 64 }
        })
    },
    brush: record({ shape: { enum: shapes }, size: { enum: [1, 3, 5, 7] }, mirror: { enum: mirrorAxes } }, {
        strength: { enum: [1, 2, 3, 4] }
    }),
    editing: worldObject,
    companions: { type: 'array', items: worldObject, minItems: 1, maxItems: 63 },
    parked: record({ draft: worldObject, draftSource: drawing, ink, tool: { enum: buildTools } })
}));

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

function workspaceBytes(slot: WorkspaceSlot) {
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

export function validWorkspace(slot: WorkspaceSlot, world: FjordWorld) {
    if (
        !valid(slot) || slot.worldId !== world.id || workspaceBytes(slot) > FILE_LIMIT
    ) {
        return false;
    }
    if (slot.drawingHistory) {
        const { past, future } = slot.drawingHistory;
        if (past.length + future.length > historyLimit || !past.every(validDrawing) || !future.every(validDrawing)) {
            return false;
        }
    }
    if (
        (slot.draftSource && !validDrawing(slot.draftSource)) || (slot.parked && !validDrawing(slot.parked.draftSource))
    ) {
        return false;
    }
    if (
        slot.portals &&
        (new Set(slot.portals.map((link) => link.object)).size !== slot.portals.length ||
            slot.portals.some((link) =>
                link.world === world.id || !world.objects.some((item) => item.id === link.object)
            ))
    ) {
        return false;
    }
    if (slot.selected && !world.objects.some((item) => item.id === slot.selected)) {
        return false;
    }
    if (Boolean(slot.draft) !== Boolean(slot.draftSource) || (slot.mode === 'Create' && !slot.draft)) {
        return false;
    }
    if (slot.editing) {
        const original = world.objects.find((item) => item.id === slot.editing?.id);
        if (!original || !jsonEquals(original, slot.editing) || slot.draft?.id !== original.id) {
            return false;
        }
    }
    if (slot.parked && (!slot.editing || !inspectWorld(placeObject(world, slot.parked.draft, 'new')).world)) {
        return false;
    }
    if (slot.draft && !inspectWorld(placeObject(world, slot.draft, slot.editing ? 'move' : 'new')).world) {
        return false;
    }
    const { pending, companions, placement } = slot;
    if (!pending) {
        return !companions;
    }
    if (!validPlacementSource(slot, world, pending)) {
        return false;
    }
    return !!inspectWorld(placementWorld(world, placement, { pending, companions })).world;
}

function validPlacementSource(slot: WorkspaceSlot, world: FjordWorld, pending: WorldObject) {
    const { companions, editing, placement, draft } = slot;
    if (placement === 'new') {
        return !editing && !companions && pending.id === draft?.id;
    }
    if (placement === 'move' && pending.id !== slot.selected) {
        return false;
    }
    if (
        placement === 'copy' && draft &&
        (pending.id === draft.id || companions?.some((item) => item.id === draft.id))
    ) {
        return false;
    }
    if (editing) {
        return !companions && (placement === 'copy' || pending.id === editing.id);
    }
    if (!companions) {
        return !pending.group;
    }
    if (pending.id !== pending.group || companions.some((item) => item.group !== pending.id)) {
        return false;
    }
    const ids = new Set([pending.id, ...companions.map((item) => item.id)]);
    if (ids.size !== companions.length + 1) {
        return false;
    }
    if (placement === 'copy') {
        return true;
    }
    const source = moveSource(world, pending);
    return source.length === ids.size && source.every((item) => ids.has(item.id));
}
