import { computeChangedBlocks } from '../materials/changed-blocks.ts';
import { toDrawing } from '../materials/face-paint.ts';
import { type FjordWorld, type WorldObject } from './fjord-world.ts';
import { beginCollection, beginPlacement, open } from './history/build-workspace.ts';
import { History } from './history/edit-history.ts';
import { observeDrawing, observePeerEdit } from './history/peer-edits.ts';
import { undoHistory } from './history/undo-history.ts';
import { WorkspaceTabs } from './history/workspace-tabs.ts';
import { worldIssue } from './history/world-issue.ts';
import { type StudioMode, type StudioView } from './studio-view.ts';

export class Workspaces {
    private readonly tabs: WorkspaceTabs;
    readonly observePeerEdit;
    readonly observeDrawing;
    readonly worldIssue;
    readonly step;
    readonly beginCollection;
    readonly beginPlacement;
    readonly open;
    readonly restore;
    readonly snapshot;
    readonly remember;
    constructor(scope: 'solo' | 'room' = 'solo') {
        const tabs = new WorkspaceTabs(scope);
        this.tabs = tabs;
        this.observePeerEdit = observePeerEdit.bind(undefined, tabs);
        this.observeDrawing = observeDrawing.bind(undefined, tabs);
        this.worldIssue = worldIssue.bind(undefined, tabs);
        this.step = undoHistory.bind(undefined, tabs);
        this.beginCollection = beginCollection.bind(undefined, tabs);
        this.beginPlacement = beginPlacement.bind(undefined, tabs);
        this.open = open.bind(undefined, tabs);
        this.restore = tabs.restore.bind(tabs);
        this.snapshot = tabs.snapshot.bind(tabs);
        this.remember = tabs.remember.bind(tabs);
    }
    get drawing() {
        return this.tabs.drawing;
    }
    get building() {
        return this.tabs.building;
    }
    get submittedDraft() {
        return this.tabs.submittedDraft;
    }
    set submittedDraft(item: WorldObject | undefined) {
        this.tabs.submittedDraft = item;
    }
    resetSharedHistory() {
        this.tabs.drawing = new History();
        this.tabs.building = new History();
    }

    history(mode: StudioMode) {
        return mode === 'Create' ? this.tabs.creation : mode === 'Draw' ? this.tabs.drawing : this.tabs.building;
    }

    recordCreation({ draft, draftSource }: StudioView) {
        if (draft && draftSource) {
            this.tabs.creation.record({ draft, draftSource });
        }
    }

    record(view: StudioView, world: FjordWorld) {
        if (view.mode === 'Draw' && view.world.sketch !== world.sketch) {
            this.tabs.drawing.record({ sketch: view.world.sketch, expected: world.sketch });
        }
        else {
            const replacedSketch = world.sketch !== view.world.sketch ? world.sketch : undefined;
            const blocks = this.tabs.shared ? computeChangedBlocks(view.world, world) : undefined;
            this.tabs.building.record({ world: view.world, expected: world, replacedSketch, blocks });
            if (replacedSketch) {
                this.tabs.drawing = new History();
            }
        }
    }

    resetCreation() {
        this.tabs.submittedDraft = undefined;
        this.tabs.creation = new History();
        this.tabs.create = {};
        if (this.tabs.build.placement === 'new') {
            this.tabs.build = { ...this.tabs.build, pending: undefined, tool: 'Orbit' };
        }
    }

    editCreation(view: StudioView, original: WorldObject): Partial<StudioView> {
        if (view.draft && view.draftSource) {
            this.tabs.parked = {
                draft: view.draft,
                draftSource: view.draftSource,
                ink: this.tabs.create.ink ?? this.tabs.drawInk,
                tool: this.tabs.create.tool ?? 'Orbit'
            };
            this.tabs.parkedHistory = this.tabs.creation;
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
        const parked = this.tabs.parked;
        this.resetCreation();
        if (parked) {
            this.tabs.creation = this.tabs.parkedHistory ?? new History();
            this.tabs.create = { ink: parked.ink, tool: parked.tool };
            this.tabs.parked = undefined;
            this.tabs.parkedHistory = undefined;
        }
        return { editing: undefined, draft: parked?.draft, draftSource: parked?.draftSource };
    }
}
