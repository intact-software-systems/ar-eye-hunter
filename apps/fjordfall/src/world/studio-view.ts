import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { Stroke } from '../drawing/board/stroke.ts';
import { allowsShape, type Brush } from '../drawing/sculpt/block-stroke.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { PartTool } from '../parts/part-selection.ts';
import type { RuleAction } from '../rules/rule-actions.ts';
import { savedWorldLabel } from '../terrain/favourites/world-favourites.ts';
import type { TerrainTool } from '../terrain/terrain-editor.tsx';
import { placementWorld } from './collection.ts';
import type {
    FjordWorld,
    PlacementKind,
    WorldObject
} from './fjord-world.ts';
import { residentSurfaceIssue, type PlacementProposal } from './placement/resident-surface.ts';
import { resolveArrivalReturn } from './placement/resolve-arrival-return.ts';
import type { Surface } from './release/find-spot.ts';
import type { WorldPortal } from './storage/workspace-slot.ts';
import type { OutlinePreview } from './studio/outline-preview.ts';
import type { RevisionPreview } from './studio/revision-preview.ts';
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
        readonly world: FjordWorld;
        readonly kind: 'game';
        readonly label?: never;
        readonly source?: never;
        readonly candidate?: never;
        readonly libraryReturn?: never;
    } | {
        readonly kind: 'object';
        readonly libraryReturn?: Pick<
            StudioView,
            'mode' | 'target' | 'multi' | 'outline' | 'revision' | 'terrainTool' | 'dragBrush' | 'notice'
        >;
        readonly candidate?: WorldObject;
        readonly world: FjordWorld;
        readonly label: string;
        readonly source: string;
    };
    readonly worlds: readonly FjordWorld[];
    readonly target: {
        action: RuleAction | { readonly kind: 'Story'; readonly slot: number; readonly target: string; };
        candidate: string;
    } | undefined;
    readonly selected: string;
    readonly arrival?: WorldObject;
    readonly arrivalReturn?: WorldObject;
    readonly arrivalFocus?: 'move' | 'edit';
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
    readonly outline?: OutlinePreview;
    readonly draftSource?: Drawing;
    readonly draftNotice: string;
    readonly draftSaving: boolean;
    readonly archiving: boolean;
    readonly draftSaveFailed: boolean;
    readonly terrainTool?: TerrainTool;
    readonly partTool?: PartTool;
    readonly tool: BuildTool;
    readonly ink: number;
    readonly notice: string;
    readonly noticeKind?: 'success' | 'waiting' | 'saving-copy';
    readonly status: WorldLibrary.Status;
    readonly busy: boolean;
    readonly placement: PlacementKind;
    readonly pending: WorldObject | undefined;
    readonly missingSurface?: Surface;
    readonly invalid: string;
}

export function canSwitchWorld(view: StudioView) {
    return !view.archiving && workspaceReady(view);
}

export function workspaceReady(view: StudioView) {
    return !view.busy && view.status === 'Saved' && !view.draftSaving && !view.draftSaveFailed;
}

export function portalLabel(slot: FjordWorld, worlds: readonly FjordWorld[]) {
    if (!worlds.some((other) => other.id !== slot.id && other.name === slot.name)) {
        return slot.name;
    }
    return savedWorldLabel(worlds, slot);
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
        archiving: false,
        draftSaveFailed: false,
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
        change.missingSurface !== undefined || change.pending !== undefined || change.draft !== undefined;
}

export function computePlacementPreview(
    world: FjordWorld,
    placement: PlacementKind,
    proposal: PlacementProposal
): Partial<StudioView> {
    const result = inspectWorld(placementWorld(world, placement, proposal), undefined, proposal);
    if (!result.world) {
        return { notice: result.issues[0] };
    }
    const invalid = result.issues[0] ?? residentSurfaceIssue(world, proposal);
    return { pending: proposal.pending, companions: proposal.companions, invalid, notice: '' };
}
export function updateStudioView(view: StudioView, change: Partial<StudioView>) {
    const sceneChanged = change.world || change.mode;
    const clearTarget = sceneChanged || change.tool || change.selected !== undefined;
    const revision = clearTarget || change.pending || change.draft ? undefined : view.revision;
    const multi = sceneChanged ? undefined : view.multi;
    const companions = 'pending' in change ? undefined : view.companions;
    const placementChanged = 'pending' in change && change.pending?.id !== view.pending?.id;
    const draftCopyOf = 'draft' in change && change.draft?.id !== view.draft?.id ? undefined : view.draftCopyOf;
    const next = {
        ...view,
        ...(clearTarget || change.pending || change.multi || change.target
            ? { arrival: undefined, arrivalFocus: undefined }
            : {}),
        arrivalReturn: resolveArrivalReturn(view, change, placementChanged),
        noticeKind: change.notice === undefined ? view.noticeKind : change.noticeKind,
        revision,
        outline: resolveOutlinePreview(view, change),
        multi,
        companions,
        missingSurface: placementChanged ? undefined : view.missingSurface,
        draftCopyOf,
        target: clearTarget ? undefined : view.target,
        ...change
    };
    if (
        next.dragBrush && (
            next.mode !== 'Build' || next.busy || next.selected !== view.selected || next.pending ||
            next.partTool || next.multi || next.target || next.revision ||
            !['Add', 'Remove', 'Paint'].includes(next.tool)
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

function resolveOutlinePreview(view: StudioView, change: Partial<StudioView>): OutlinePreview | undefined {
    const { outline, draft } = view;
    if (
        !outline || change.world || change.mode || change.selected !== undefined || change.pending ||
        change.revision || change.partTool || !['Orbit', 'Pan'].includes(change.tool ?? 'Orbit')
    ) {
        return;
    }
    if (!('draft' in change)) {
        return outline;
    }
    if (!draft || !change.draft) {
        return;
    }

    // Acceptance commits the preview model. Only the title and heading can change independently.
    const { sketch, ...before } = draft;
    const { sketch: nextSketch, ...after } = change.draft;
    const { name, forward } = after;
    if (sketch !== nextSketch || !jsonEquals({ ...before, name, forward }, after)) {
        return;
    }
    return { ...outline, model: { ...outline.model, name, forward } };
}
