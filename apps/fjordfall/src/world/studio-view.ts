import { jsonEquals } from '@shared/repository/state-utils.ts';

import { allowsShape, type Brush } from '../drawing/block-stroke.ts';
import type { Stroke } from '../drawing/stroke.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { RoomChange } from '../multiplayer/room-edits.ts';
import type { PartTool } from '../parts/part-selection.ts';
import type { RuleAction } from '../rules/object-rule.ts';
import type { TerrainTool } from '../terrain/terrain-editor.tsx';
import {
    moveSource,
    placementWorld,
    type Placement
} from './collection.ts';
import {
    type FjordWorld,
    type PlacementKind,
    type WorldObject
} from './fjord-world.ts';
import type { RevisionPreview } from './revision-preview.ts';
import type { WorldPortal } from './workspace-slot.ts';
import { inspectWorld } from './world-file.ts';
import type { WorldLibrary } from './world-library.ts';

export type StudioMode = 'Draw' | 'Create' | 'Build' | 'Play';
export const buildTools = ['Orbit', 'Pan', 'Add', 'Remove', 'Paint', 'Move', 'Camera'] as const;
export type BuildTool = typeof buildTools[number];
export interface StudioView {
    readonly portals: readonly WorldPortal[];
    readonly returnWorld: string | undefined;
    readonly world: FjordWorld;
    readonly testing?: {
        readonly candidate?: WorldObject;
        readonly world: FjordWorld;
        readonly label: string;
        readonly source: string;
    };
    readonly worlds: readonly FjordWorld[];
    readonly target: { action: RuleAction; candidate: string; } | undefined;
    readonly selected: string;
    readonly multi?: readonly string[];
    readonly companions?: readonly WorldObject[];
    readonly mode: StudioMode;
    readonly brush: Brush;
    readonly dragBrush: Brush | undefined;
    readonly drawTool: Stroke['tool'];
    readonly draft?: WorldObject;
    readonly draftCopyOf?: string;
    readonly editing?: WorldObject;
    readonly revision?: RevisionPreview;
    readonly draftSource?: Drawing;
    readonly draftNotice: string;
    readonly draftSaving: boolean;
    readonly terrainTool?: TerrainTool;
    readonly partTool?: PartTool;
    readonly tool: BuildTool;
    readonly ink: number;
    readonly notice: string;
    readonly status: WorldLibrary.Status;
    readonly busy: boolean;
    readonly placement: PlacementKind;
    readonly pending: WorldObject | undefined;
    readonly invalid: string;
}

export function portalLabel(slot: FjordWorld, worlds: readonly FjordWorld[]) {
    if (!worlds.some((other) => other.id !== slot.id && other.name === slot.name)) {
        return slot.name;
    }
    return slot.name + ' · ' + slot.objects.length + ' objects · ' +
        (worlds.findIndex((other) => other.id === slot.id) + 1);
}
export function openStudioView(world: FjordWorld, playing = false): StudioView {
    return {
        world,
        worlds: [],
        portals: [],
        returnWorld: undefined,
        testing: undefined,
        target: undefined,
        selected: '',
        mode: playing ? 'Play' : world.objects.length ? 'Build' : 'Draw',
        dragBrush: undefined,
        brush: { shape: 'Brush', strength: 1, size: 1, mirror: 'Off' },
        drawTool: 'Pencil',
        draft: undefined,
        editing: undefined,
        revision: undefined,
        draftSource: undefined,
        draftNotice: '',
        draftSaving: false,
        terrainTool: undefined,
        partTool: undefined,
        tool: 'Orbit',
        ink: 3,
        notice: '',
        status: 'Saved',
        busy: false,
        placement: 'new',
        pending: undefined,
        invalid: ''
    };
}
export function editView(view: StudioView, world: FjordWorld): Partial<StudioView> {
    const selected = view.mode === 'Create' || world.objects.some((item) => item.id === view.selected)
        ? view.selected
        : '';
    return { world, selected, notice: '', pending: undefined, invalid: '' };
}

export function workspaceChanged(view: StudioView, change: Partial<StudioView>) {
    // Saving the world advances its local revision. Bind the workspace to that revision once it is durable.
    if (
        'testing' in change || view.busy || view.status !== 'Saved' || change.world || change.draftSaving !== undefined
    ) {
        return false;
    }
    return change.portals !== undefined || change.status === 'Saved' || change.mode !== undefined ||
        change.drawTool !== undefined ||
        change.brush !== undefined || change.ink !== undefined || change.tool !== undefined ||
        change.selected !== undefined ||
        change.pending !== undefined || change.draft !== undefined;
}

export function receiveRoomView(view: StudioView, change: RoomChange): Partial<StudioView> {
    const reset = change.resetHistory ? { dragBrush: undefined } : {};
    if (!change.world) {
        return reset;
    }
    // A matching acknowledgement updates only the badge. A different accepted order must reach the editor.
    if (
        !change.resetHistory && change.playing === undefined && !change.notice && jsonEquals(view.world, change.world)
    ) {
        return {};
    }
    const next = {
        ...editView(view, change.world),
        ...reset,
        ...(view.testing ? { testing: undefined, mode: 'Build' as const } : {}),
        notice: change.notice ?? (view.testing ? 'World changed. Try again.' : '')
    };
    if (change.playing !== undefined) {
        return { ...next, mode: change.playing ? 'Play' : 'Build', tool: 'Orbit' };
    }
    if (view.testing?.candidate) {
        // The private draft isn't in the shared world's selection list.
        return { ...next, mode: 'Create', selected: view.testing.source };
    }
    if (!view.pending) {
        return next;
    }
    const { pending, placement } = view;
    const world = change.world;
    if (placement === 'move') {
        const source = moveSource(view.world, pending);
        const current = moveSource(world, pending);
        if (!current.length || !jsonEquals(source, current)) {
            return {
                ...next,
                tool: 'Orbit',
                notice: change.notice || 'The creation changed or was removed. Choose a creation to move again.'
            };
        }
    }
    if (placement === 'new' && !jsonEquals(view.world.sketch, world.sketch)) {
        return {
            ...next,
            tool: 'Orbit',
            notice: change.notice || 'The shared drawing changed. Open Draw and try Make 3D again.'
        };
    }
    const preview = computePlacementPreview(world, placement, { pending, companions: view.companions });
    return { ...next, ...preview, tool: preview.pending ? 'Move' : 'Orbit', notice: change.notice || preview.notice };
}

export function computePlacementPreview(
    world: FjordWorld,
    placement: PlacementKind,
    proposal: Placement
): Partial<StudioView> {
    const result = inspectWorld(placementWorld(world, placement, proposal));
    if (!result.world) {
        return { notice: result.issues[0] };
    }
    return { pending: proposal.pending, companions: proposal.companions, invalid: result.issues[0] ?? '', notice: '' };
}
export function updateStudioView(view: StudioView, change: Partial<StudioView>) {
    const clearTarget = change.world || change.mode || change.tool || change.selected !== undefined;
    const revision = clearTarget || change.pending || change.draft ? undefined : view.revision;
    const multi = change.world || change.mode ? undefined : view.multi;
    const companions = 'pending' in change ? undefined : view.companions;
    const draftCopyOf = 'draft' in change && change.draft?.id !== view.draft?.id ? undefined : view.draftCopyOf;
    const next = {
        ...view,
        revision,
        multi,
        companions,
        draftCopyOf,
        target: clearTarget ? undefined : view.target,
        ...change
    };
    if (
        next.dragBrush && (
            next.mode !== 'Build' || next.busy || next.selected !== view.selected || next.pending ||
            next.partTool || next.multi || next.target || next.revision ||
            (next.tool !== 'Add' && next.tool !== 'Remove' && next.tool !== 'Paint')
        )
    ) {
        next.dragBrush = undefined;
    }
    if (next.mode === 'Create' && !allowsShape(next.tool, next.brush.shape)) {
        next.brush = { ...next.brush, shape: 'Brush' };
    }
    if (next.terrainTool && (next.mode !== 'Build' || next.pending || next.selected)) {
        return { ...next, terrainTool: undefined };
    }
    if (next.partTool && (next.pending || next.selected !== next.partTool.object)) {
        return { ...next, partTool: undefined };
    }
    return next;
}
