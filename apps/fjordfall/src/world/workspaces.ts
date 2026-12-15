import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { Drawing } from '../layers/drawing-layers.ts';
import {
    blocksOverlap,
    computeChangedBlocks,
    type ChangedBlocks
} from '../materials/changed-blocks.ts';
import { toDrawing } from '../materials/face-paint.ts';
import { mergeWorld } from '../multiplayer/merge-world.ts';
import type { PeerEdit } from '../multiplayer/room-edits.ts';
import { collectionPlacement, moveSource, transformCollection } from './collection.ts';
import {
    placeObject,
    type FjordWorld,
    type WorldObject
} from './fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from './solo-design.ts';
import {
    computePlacementPreview,
    type StudioMode,
    type StudioView
} from './studio-view.ts';
import { historyLimit, type WorkspaceState } from './workspace-slot.ts';
import { inspectWorld, validateWorld } from './world-file.ts';

class History<T> {
    readonly past: T[] = [];
    readonly future: T[] = [];

    peek(redo: boolean) {
        return (redo ? this.future : this.past).at(-1);
    }

    record(value: T) {
        this.past.push(value);
        if (this.past.length > historyLimit) {
            this.past.shift();
        }
        this.future.length = 0;
    }

    step(redo: boolean, current: T) {
        const previous = (redo ? this.future : this.past).pop();
        if (previous !== undefined) {
            (redo ? this.past : this.future).push(current);
        }
        return previous;
    }
}

interface WorldEdit {
    readonly world: FjordWorld;
    readonly expected: FjordWorld;
    readonly replacedSketch?: Drawing;
    readonly blocks?: ChangedBlocks;
    superseded?: boolean;
}
interface DrawingEdit {
    readonly sketch: Drawing;
    readonly expected: Drawing;
    superseded?: boolean;
}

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

interface DraftEdit {
    readonly draft: WorldObject;
    readonly draftSource: Drawing;
}

export function withPlacement(item: WorldObject, source: WorldObject): WorldObject {
    const { height, scale, ...rest } = item;
    return transformCollection({ pending: item }, {
        ...rest,
        x: source.x,
        z: source.z,
        turns: source.turns,
        ...(source.scale === undefined ? {} : { scale: source.scale }),
        ...(source.height === undefined ? {} : { height: source.height })
    }).pending;
}

export class Workspaces {
    private active: WorkspaceState['mode'] = 'Draw';
    private drawInk = 3;
    private create: Partial<StudioView> = {};
    private build: Partial<StudioView> = {};
    private moveSource?: readonly WorldObject[];
    submittedDraft?: WorldObject;
    private parked?: WorkspaceState['parked'];
    private parkedHistory?: History<DraftEdit>;
    drawing = new History<DrawingEdit>();
    private creation = new History<DraftEdit>();
    building = new History<WorldEdit>();
    private readonly shared: boolean;
    constructor(scope: 'solo' | 'room' = 'solo') {
        this.shared = scope === 'room';
    }

    resetSharedHistory() {
        this.drawing = new History();
        this.building = new History();
    }

    observePeerEdit(observation: PeerEdit) {
        if (observation === 'gap') {
            for (const edit of [...this.drawing.past, ...this.drawing.future]) {
                edit.superseded = true;
            }
        }
        else {
            this.observeDrawing(observation.before.sketch, observation.after.sketch);
        }

        const { past, future } = this.building;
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
    observeDrawing(before: Drawing, after: Drawing) {
        if (before === after || (!this.drawing.past.length && !this.drawing.future.length)) {
            return;
        }
        const changed = computeChangedPixels(before, after);
        if (!changed.size) {
            return;
        }
        for (const edit of [...this.drawing.past, ...this.drawing.future]) {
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

    restore(view: StudioView, state: WorkspaceState): StudioView {
        if (!this.shared && state.drawingHistory) {
            for (const side of ['past', 'future'] as const) {
                const stack = state.drawingHistory[side];
                stack.forEach((sketch, index) => {
                    this.drawing[side].push({ sketch, expected: stack[index + 1] ?? view.world.sketch });
                });
            }
        }
        this.drawInk = state.drawInk;
        this.parked = state.parked;
        this.create = { ink: state.createInk, tool: state.createTool };
        this.remember({
            ...view,
            mode: 'Build',
            ink: state.buildInk,
            tool: state.buildTool,
            selected: state.selected,
            pending: state.pending ?? undefined,
            companions: state.pending ? state.companions : undefined,
            placement: state.placement
        });
        const restored = {
            ...view,
            portals: state.portals ?? [],
            brush: state.brush ? { ...state.brush, strength: state.brush.strength ?? 1 } : view.brush,
            drawTool: state.drawTool,
            draft: state.draft ?? undefined,
            editing: state.editing,
            draftSource: state.draftSource ?? undefined
        };
        return { ...restored, ...this.open(state.mode, restored) };
    }

    snapshot(view: StudioView): WorkspaceState {
        const { past, future } = this.drawing;
        return {
            mode: this.active,
            ...(!this.shared && (past.length || future.length)
                ? {
                    drawingHistory: { past: past.map((edit) => edit.sketch), future: future.map((edit) => edit.sketch) }
                }
                : {}),
            ...(view.portals.length
                ? { portals: view.portals.filter((link) => view.world.objects.some((item) => item.id === link.object)) }
                : {}),
            brush: view.brush,
            drawTool: view.drawTool,
            drawInk: this.drawInk,
            createTool: this.create.tool ?? 'Orbit',
            createInk: this.create.ink ?? this.drawInk,
            buildTool: this.build.tool ?? 'Orbit',
            buildInk: this.build.ink ?? 3,
            selected: this.build.selected ?? '',
            placement: this.build.placement ?? 'new',
            pending: this.build.pending ?? null,
            ...(this.build.companions ? { companions: this.build.companions } : {}),
            draft: view.draft ?? null,
            ...(view.editing ? { editing: view.editing } : {}),
            ...(this.parked ? { parked: this.parked } : {}),
            draftSource: view.draftSource ?? null
        };
    }

    history(mode: StudioMode) {
        return mode === 'Create' ? this.creation : mode === 'Draw' ? this.drawing : this.building;
    }

    recordCreation({ draft, draftSource }: StudioView) {
        if (draft && draftSource) {
            this.creation.record({ draft, draftSource });
        }
    }

    record(view: StudioView, world: FjordWorld) {
        if (view.mode === 'Draw' && view.world.sketch !== world.sketch) {
            this.drawing.record({ sketch: view.world.sketch, expected: world.sketch });
        }
        else {
            const replacedSketch = world.sketch !== view.world.sketch ? world.sketch : undefined;
            const blocks = this.shared ? computeChangedBlocks(view.world, world) : undefined;
            this.building.record({ world: view.world, expected: world, replacedSketch, blocks });
            if (replacedSketch) {
                this.drawing = new History();
            }
        }
    }

    worldIssue(view: StudioView, world: FjordWorld) {
        if (this.shared && hasSoloDesign(world)) {
            return soloDesignNotice;
        }
        const [issue] = validateWorld(world);
        if (issue || !view.draft) {
            return issue;
        }
        const { draft, pending, editing } = view;
        if (this.parked && !inspectWorld(placeObject(world, this.parked.draft, 'new')).world) {
            return 'This change would break a link in your other draft.';
        }
        if (pending && (editing || pending.id === draft.id) && world.objects.includes(pending)) {
            return;
        }
        if (editing) {
            const current = world.objects.find((item) => item.id === editing.id);
            if (!jsonEquals(current, editing) || !inspectWorld(placeObject(world, draft, 'move')).world) {
                return 'Finish editing this creation in Create first.';
            }
            return;
        }
        if (this.submittedDraft?.id === draft.id) {
            return;
        }
        const preview = inspectWorld(placeObject(world, draft, 'new'));
        if (!preview.world) {
            return 'This change would break your draft. Open Create and update it first. ' + preview.issues[0];
        }
    }

    step(view: StudioView, redo: boolean): Partial<StudioView> | undefined {
        const { world } = view;
        if (view.mode === 'Create' && view.draft && view.draftSource) {
            const edit = this.creation.peek(redo);
            if (!edit) {
                return;
            }
            const preview = inspectWorld(placeObject(world, edit.draft, view.editing ? 'move' : 'new'));
            if (!preview.world) {
                return {
                    notice: 'Restore the missing target in Build before restoring this draft. ' + preview.issues[0]
                };
            }
            this.creation.step(redo, { draft: view.draft, draftSource: view.draftSource });
            return { ...edit, partTool: undefined, notice: '' };
        }
        if (view.mode === 'Draw') {
            const edit = this.drawing.peek(redo);
            if (!edit) {
                return;
            }
            const previous = !edit.superseded && this.restoreEdit({ ...world, sketch: edit.expected }, world, {
                ...world,
                sketch: edit.sketch
            });
            if (!previous) {
                (redo ? this.drawing.future : this.drawing.past).pop();
                return { notice: 'Another player changed this drawing. Skipped this edit.' };
            }
            const notice = this.worldIssue(view, previous);
            if (notice) {
                return { notice };
            }
            this.drawing.step(redo, { sketch: world.sketch, expected: previous.sketch });
            return { world: previous };
        }
        return this.stepBuild(view, redo);
    }

    private stepBuild(view: StudioView, redo: boolean): Partial<StudioView> | undefined {
        const { world } = view;
        const entry = this.building.peek(redo);
        if (!entry) {
            return;
        }
        // Undoing placement may restore its consumed drawing, never overwrite a later one.
        const replace = entry.replacedSketch && jsonEquals(entry.replacedSketch, world.sketch);
        const target = replace ? entry.world : { ...entry.world, sketch: world.sketch };
        const expected = replace ? entry.expected : { ...entry.expected, sketch: world.sketch };
        const previous = !entry.superseded && this.restoreEdit(expected, world, target);
        if (!previous) {
            (redo ? this.building.future : this.building.past).pop();
            return { notice: 'Another player changed this build. Skipped this edit.' };
        }
        const notice = this.worldIssue(view, previous);
        if (notice) {
            return { notice };
        }
        this.building.step(redo, {
            world,
            expected: previous,
            blocks: entry.blocks,
            replacedSketch: replace ? entry.world.sketch : undefined
        });
        return { world: previous };
    }

    private restoreEdit(expected: FjordWorld, current: FjordWorld, target: FjordWorld) {
        if (!this.shared) {
            return target;
        }
        const result = mergeWorld(expected, current, target);
        return result.right && !jsonEquals(result.right, current) ? result.right : undefined;
    }

    remember(view: StudioView) {
        if (view.mode === 'Play') {
            return;
        }
        this.active = view.mode;
        const { ink, tool, terrainTool, selected, pending, placement } = view;
        // Only Parts owns a selection that can survive leaving its inspector.
        const partTool = view.partTool?.animating ? undefined : view.partTool;
        if (view.mode === 'Draw') {
            this.drawInk = ink;
        }
        if (view.mode === 'Create') {
            this.create = { ink, tool, partTool };
        }
        if (view.mode === 'Build') {
            this.build = {
                ink,
                tool,
                partTool,
                terrainTool,
                selected,
                pending,
                placement,
                companions: view.companions
            };
            this.moveSource = placement === 'move' && pending
                ? moveSource(view.world, pending)
                : undefined;
        }
    }

    resetCreation() {
        this.submittedDraft = undefined;
        this.creation = new History();
        this.create = {};
        if (this.build.placement === 'new') {
            this.build = { ...this.build, pending: undefined, tool: 'Orbit' };
        }
    }

    editCreation(view: StudioView, original: WorldObject): Partial<StudioView> {
        if (view.draft && view.draftSource) {
            this.parked = {
                draft: view.draft,
                draftSource: view.draftSource,
                ink: this.create.ink ?? this.drawInk,
                tool: this.create.tool ?? 'Orbit'
            };
            this.parkedHistory = this.creation;
        }
        this.resetCreation();
        return {
            ...this.open('Create', view),
            selected: original.id,
            editing: original,
            draft: original,
            draftSource: toDrawing(original.sketch)
        };
    }

    finishCreation(): Partial<StudioView> {
        const parked = this.parked;
        this.resetCreation();
        if (parked) {
            this.creation = this.parkedHistory ?? new History();
            this.create = { ink: parked.ink, tool: parked.tool };
            this.parked = undefined;
            this.parkedHistory = undefined;
        }
        return { editing: undefined, draft: parked?.draft, draftSource: parked?.draftSource };
    }

    beginCollection(view: StudioView, items: readonly WorldObject[]): Partial<StudioView> {
        if (view.mode === 'Play' && this.build.pending) {
            return { notice: 'Finish or cancel the placement in Build first.' };
        }
        if (view.editing) {
            return { notice: 'Finish editing in Create before starting another placement.' };
        }
        const ids = new Set(items.map((item) => item.id));
        if (!ids.size || ids.size !== items.length || (view.draft && ids.has(view.draft.id))) {
            return { notice: 'Choose a collection with unique creation IDs.' };
        }
        const proposal = items.length === 1 ? { pending: items[0] } : collectionPlacement(items);
        const preview = computePlacementPreview(view.world, 'copy', proposal);
        if (!preview.pending) {
            return preview;
        }
        return { ...this.open('Build', view), placement: 'copy', tool: 'Move', ...preview };
    }

    beginPlacement(view: StudioView): Partial<StudioView> {
        const { world, draft, draftSource } = view;
        if (!draft || !jsonEquals(world.sketch, draftSource)) {
            return { notice: 'The drawing changed. Open Draw and try Make 3D again.' };
        }
        const build = this.open('Build', view);
        const item = build.pending?.id === draft.id ? build.pending : draft;
        const preview = computePlacementPreview(world, 'new', { pending: item });
        if (!preview.pending) {
            return { notice: preview.notice ?? 'Cannot place this creation.' };
        }
        return { ...build, placement: 'new', tool: 'Move', ...preview };
    }

    open(mode: StudioMode, view: StudioView): Partial<StudioView> {
        const base: Partial<StudioView> = {
            mode,
            selected: '',
            ink: this.drawInk,
            tool: 'Orbit',
            pending: undefined,
            terrainTool: undefined,
            partTool: undefined,
            invalid: '',
            notice: ''
        };
        if (mode === 'Create') {
            return { ...base, ...this.create, selected: view.draft?.id ?? '' };
        }
        if (mode !== 'Build') {
            return base;
        }
        const { world, draft } = view;
        const { selected, pending, placement } = this.build;
        const active = world.objects.find((item) => item.id === selected);
        const build = { ...base, ...this.build, selected: active?.id ?? '' };
        if (!pending || !placement) {
            return build;
        }
        if (
            (placement === 'move' && (!active || !jsonEquals(moveSource(world, pending), this.moveSource))) ||
            (placement === 'new' && (draft?.id !== pending.id || !jsonEquals(world.sketch, view.draftSource)))
        ) {
            return {
                ...build,
                pending: undefined,
                companions: undefined,
                tool: 'Orbit',
                notice: 'The source changed. Start placement again.'
            };
        }
        const item = draft?.id === pending.id
            ? withPlacement(draft, pending)
            : pending;
        const preview = computePlacementPreview(world, placement, { pending: item, companions: this.build.companions });
        return {
            ...build,
            pending: undefined,
            companions: undefined,
            ...preview,
            tool: preview.pending ? 'Move' : 'Orbit'
        };
    }
}
