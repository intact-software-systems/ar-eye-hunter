import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import {
    placeObject,
    type FjordWorld,
    type WorldObject
} from './fjord-world.ts';
import {
    computePlacementPreview,
    type StudioMode,
    type StudioView
} from './studio-view.ts';
import type { WorkspaceState } from './workspace-slot.ts';
import { inspectWorld, validateWorld } from './world-file.ts';

class History<T> {
    readonly past: T[] = [];
    readonly future: T[] = [];

    peek(redo: boolean) {
        return (redo ? this.future : this.past).at(-1);
    }

    record(value: T) {
        this.past.push(value);
        if (this.past.length > 50) {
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
    readonly replacedSketch?: Sketch;
}

interface DraftEdit {
    readonly draft: WorldObject;
    readonly draftSource: Sketch;
}

export class Workspaces {
    private active: WorkspaceState['mode'] = 'Draw';
    private drawInk = 3;
    private create: Partial<StudioView> = {};
    private build: Partial<StudioView> = {};
    private moveSource?: WorldObject;
    submittedDraft?: string;
    drawing = new History<Sketch>();
    private creation = new History<DraftEdit>();
    building = new History<WorldEdit>();

    resetSharedHistory() {
        this.drawing = new History();
        this.building = new History();
    }

    restore(view: StudioView, state: WorkspaceState): StudioView {
        this.drawInk = state.drawInk;
        this.create = { ink: state.createInk, tool: state.createTool };
        this.remember({
            ...view,
            mode: 'Build',
            ink: state.buildInk,
            tool: state.buildTool,
            selected: state.selected,
            pending: state.pending ?? undefined,
            placement: state.placement
        });
        const restored = {
            ...view,
            brush: state.brush ?? view.brush,
            drawTool: state.drawTool,
            draft: state.draft ?? undefined,
            draftSource: state.draftSource ?? undefined
        };
        return { ...restored, ...this.open(state.mode, restored) };
    }

    snapshot(view: StudioView): WorkspaceState {
        return {
            mode: this.active,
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
            draft: view.draft ?? null,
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
            this.drawing.record(view.world.sketch);
        }
        else {
            const replacedSketch = world.sketch !== view.world.sketch ? world.sketch : undefined;
            this.building.record({ world: view.world, replacedSketch });
            if (replacedSketch) {
                this.drawing = new History();
            }
        }
    }

    worldIssue(view: StudioView, world: FjordWorld) {
        const [issue] = validateWorld(world);
        if (issue || !view.draft) {
            return issue;
        }
        const { draft, pending } = view;
        if ((pending?.id === draft.id && world.objects.includes(pending)) || this.submittedDraft === draft.id) {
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
            const preview = inspectWorld(placeObject(world, edit.draft, 'new'));
            if (!preview.world) {
                return {
                    notice: 'Restore the missing target in Build before restoring this draft. ' + preview.issues[0]
                };
            }
            this.creation.step(redo, { draft: view.draft, draftSource: view.draftSource });
            return { ...edit, partTool: undefined, notice: '' };
        }
        if (view.mode === 'Draw') {
            const sketch = this.drawing.peek(redo);
            if (!sketch) {
                return;
            }
            const previous = { ...world, sketch };
            const notice = this.worldIssue(view, previous);
            if (notice) {
                return { notice };
            }
            this.drawing.step(redo, world.sketch);
            return { world: previous };
        }
        const entry = this.building.peek(redo);
        if (!entry) {
            return;
        }
        // Undoing placement may restore its consumed drawing, never overwrite a later one.
        const replace = entry.replacedSketch && jsonEquals(entry.replacedSketch, world.sketch);
        const previous = replace ? entry.world : { ...entry.world, sketch: world.sketch };
        const notice = this.worldIssue(view, previous);
        if (notice) {
            return { notice };
        }
        this.building.step(redo, { world, replacedSketch: replace ? entry.world.sketch : undefined });
        return { world: previous };
    }

    remember(view: StudioView) {
        if (view.mode === 'Play') {
            return;
        }
        this.active = view.mode;
        const { ink, tool, partTool, terrainTool, selected, pending, placement } = view;
        if (view.mode === 'Draw') {
            this.drawInk = ink;
        }
        if (view.mode === 'Create') {
            this.create = { ink, tool, partTool };
        }
        if (view.mode === 'Build') {
            this.build = { ink, tool, partTool, terrainTool, selected, pending, placement };
            this.moveSource = placement === 'move' && pending
                ? view.world.objects.find((item) => item.id === pending.id)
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

    beginPlacement(view: StudioView): Partial<StudioView> {
        const { world, draft, draftSource } = view;
        if (!draft || !jsonEquals(world.sketch, draftSource)) {
            return { notice: 'The drawing changed. Open Draw and try Make 3D again.' };
        }
        const build = this.open('Build', view);
        const item = build.pending?.id === draft.id ? build.pending : draft;
        const preview = computePlacementPreview(world, 'new', item);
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
            (placement === 'move' && (!active || !jsonEquals(active, this.moveSource))) ||
            (placement === 'new' && (draft?.id !== pending.id || !jsonEquals(world.sketch, view.draftSource)))
        ) {
            return {
                ...build,
                pending: undefined,
                tool: 'Orbit',
                notice: 'The source changed. Start placement again.'
            };
        }
        const item = draft?.id === pending.id
            ? { ...draft, x: pending.x, z: pending.z, turns: pending.turns }
            : pending;
        const preview = computePlacementPreview(world, placement, item);
        return { ...build, pending: undefined, ...preview, tool: preview.pending ? 'Move' : 'Orbit' };
    }
}
