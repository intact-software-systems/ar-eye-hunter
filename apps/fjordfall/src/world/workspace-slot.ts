import { jsonEquals } from '@shared/repository/state-utils.ts';
import Ajv from 'ajv';
import { mirrorAxes, shapes, type Brush } from '../drawing/block-stroke.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import { palette } from '../drawing/palette.ts';
import { tools, type Stroke } from '../drawing/stroke.ts';
import {
    placeObject,
    type FjordWorld,
    type PlacementKind,
    type WorldObject
} from './fjord-world.ts';
import {
    record,
    sketch,
    worldObject
} from './is-world-shape.ts';
import {
    buildTools,
    type BuildTool,
    type StudioMode
} from './studio-view.ts';
import { FILE_LIMIT, inspectWorld } from './world-file.ts';

export interface WorkspaceState {
    readonly mode: Exclude<StudioMode, 'Play'>;
    readonly brush?: Brush;
    readonly drawInk: number;
    readonly drawTool: Stroke['tool'];
    readonly createInk: number;
    readonly createTool: BuildTool;
    readonly draft: WorldObject | null;
    readonly draftSource: Sketch | null;
    readonly editing?: WorldObject;
    readonly parked?: {
        readonly draft: WorldObject;
        readonly draftSource: Sketch;
        readonly ink: number;
        readonly tool: BuildTool;
    };
    readonly buildInk: number;
    readonly buildTool: BuildTool;
    readonly selected: string;
    readonly pending: WorldObject | null;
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
    draftSource: { anyOf: [sketch, { type: 'null' }] },
    buildInk: ink,
    buildTool: { enum: buildTools },
    selected: { type: 'string', maxLength: 64 },
    pending: object,
    placement: { enum: ['new', 'copy', 'move'] }
}, {
    brush: record({ shape: { enum: shapes }, size: { enum: [1, 3, 5, 7] }, mirror: { enum: mirrorAxes } }),
    editing: worldObject,
    parked: record({ draft: worldObject, draftSource: sketch, ink, tool: { enum: buildTools } })
}));

export function validWorkspace(slot: WorkspaceSlot, world: FjordWorld) {
    if (
        !valid(slot) || slot.worldId !== world.id || new TextEncoder().encode(JSON.stringify(slot)).length > FILE_LIMIT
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
    if (slot.pending) {
        if (
            slot.editing &&
            (slot.placement === 'new' || (slot.placement === 'move' && slot.pending.id !== slot.editing.id))
        ) {
            return false;
        }
        if (slot.placement === 'new' && slot.pending.id !== slot.draft?.id) {
            return false;
        }
        if (slot.placement === 'move' && (!slot.selected || slot.pending.id !== slot.selected)) {
            return false;
        }
        return !!inspectWorld(placeObject(world, slot.pending, slot.placement)).world;
    }
    return true;
}
