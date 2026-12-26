import { moveSource } from '../collection.ts';
import { type WorldObject } from '../fjord-world.ts';
import { type WorkspaceState } from '../storage/workspace-slot.ts';
import { type StudioView } from '../studio-view.ts';
import { open } from './build-workspace.ts';
import {
    History,
    type DraftEdit,
    type DrawingEdit,
    type WorldEdit
} from './edit-history.ts';

export class WorkspaceTabs {
    active: WorkspaceState['mode'] = 'Draw';
    drawInk = 3;
    create: Partial<StudioView> = {};
    build: Partial<StudioView> = {};
    moveSource?: readonly WorldObject[];
    submittedDraft?: WorldObject;
    parked?: WorkspaceState['parked'];
    parkedHistory?: History<DraftEdit>;
    drawing = new History<DrawingEdit>();
    creation = new History<DraftEdit>();
    building = new History<WorldEdit>();
    readonly shared: boolean;
    constructor(scope: 'solo' | 'room' = 'solo') {
        this.shared = scope === 'room';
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
            missingSurface: state.missingSurface,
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
        return { ...restored, ...open(this, state.mode, restored) };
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
            ...(this.build.pending && this.build.missingSurface ? { missingSurface: this.build.missingSurface } : {}),
            ...(this.build.companions ? { companions: this.build.companions } : {}),
            draft: view.draft ?? null,
            ...(view.editing ? { editing: view.editing } : {}),
            ...(this.parked ? { parked: this.parked } : {}),
            draftSource: view.draftSource ?? null
        };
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
                missingSurface: view.missingSurface,
                placement,
                companions: view.companions
            };
            this.moveSource = placement === 'move' && pending
                ? moveSource(view.world, pending)
                : undefined;
        }
    }
}
