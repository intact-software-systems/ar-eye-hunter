import { jsonEquals } from '@shared/repository/state-utils.ts';

import { RoomCopies } from '../../library/room-copies.ts';
import type { RoomSession } from '../../multiplayer/room-session.ts';
import type { PartPose } from '../../parts/animation/animation.ts';
import type { PartTool } from '../../parts/part-selection.ts';
import { GraphicsQuality, type Quality } from '../../scene/graphics-quality.ts';
import type { TerrainTool } from '../../terrain/terrain-editor.tsx';
import { CompanionChoice } from '../companion-choice.ts';
import { StudioFiles } from '../studio-files.ts';
import {
    openStudioView,
    updateStudioView,
    workspaceChanged,
    type BuildTool,
    type StudioView
} from '../studio-view.ts';
import type { Studio } from '../studio.ts';
import { Workspaces } from '../workspaces.ts';

export class StudioSession {
    readonly dependencies: Studio.Dependencies;
    private readonly listeners = new Set<() => void>();
    view: StudioView;
    room?: RoomSession;
    solo?: { view: StudioView; tabs: Workspaces; copies: RoomCopies; };
    tabs = new Workspaces();
    readonly companion = new CompanionChoice();
    readonly files: StudioFiles;
    disposed = false;
    readonly graphics = new GraphicsQuality();
    requesting = false;
    get archiving() {
        return this.view.archiving;
    }
    constructor(dependencies: Studio.Dependencies) {
        this.dependencies = dependencies;
        this.files = new StudioFiles(dependencies, this.snapshot, (change, state) => {
            if (change.world) {
                this.tabs = new Workspaces();
                const view = { ...openStudioView(change.world), ...change };
                const restored = state ? this.tabs.restore(view, state) : view;
                this.publish({ ...restored, notice: view.notice || restored.notice });
                return;
            }
            this.publish(change);
        });
        this.view = { ...openStudioView(dependencies.library.create()), busy: true };
    }
    readonly subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };
    readonly snapshot = () => this.view;
    get canUndo() {
        return !this.tabs.submittedDraft && this.tabs.history(this.view.mode).past.length > 0;
    }
    get canRedo() {
        return !this.tabs.submittedDraft && this.tabs.history(this.view.mode).future.length > 0;
    }
    get selection() {
        if (this.view.mode === 'Create') {
            return this.view.draft;
        }
        return this.view.world.objects.find((item) => item.id === this.view.selected);
    }
    get arrival() {
        const { arrival, mode, world, testing } = this.view;
        return arrival && arrival === this.selection && mode === 'Build' && !this.room && !world.game && !testing
            ? arrival
            : undefined;
    }
    get sketch() {
        return this.selection?.sketch ?? this.view.world.sketch;
    }
    publish(change: Partial<StudioView>, workspace: 'save' | 'transient' = 'save') {
        if (this.disposed) {
            return;
        }
        const previous = this.view;
        this.view = updateStudioView(previous, change);
        if (this.room && previous.editing && !this.view.editing) {
            this.room.leases.release();
        }
        if (this.room && this.view.editing && this.view.draft && previous.draft !== this.view.draft) {
            this.room.leases.preview(this.view.draft);
        }
        this.tabs.remember(this.view);
        if (!this.room && workspace === 'save' && workspaceChanged(this.view, change)) {
            this.saveWorkspace();
        }
        for (const listener of this.listeners) {
            listener();
        }
    }
    saveWorkspace() {
        const { world } = this.view;
        if (!this.view.worlds.length) {
            void this.files.save();
            return;
        }
        const save = this.dependencies.library.saveWorkspace(world, this.tabs.snapshot(this.view));
        if (save) {
            this.files.draftSave = save;
            this.view = { ...this.view, draftSaving: true };
            void save.then((draftNotice) => {
                if (this.files.draftSave !== save) {
                    return;
                }
                const result = { draftSaving: false, draftNotice, draftSaveFailed: !!draftNotice };
                if (this.solo) {
                    this.solo.view = { ...this.solo.view, ...result };
                }
                else if (this.view.world.id === world.id) {
                    this.publish(result);
                }
            });
        }
    }
    get roomCopyStatus() {
        return this.room && this.solo?.copies.status(this.room.head.revision);
    }
    get roomCopyNotice() {
        return this.solo?.copies.notice;
    }
    async dispose() {
        if (!this.disposed && !this.room && this.view.status === 'Saving') {
            // Queue the final tools and selection after the world write, whose observer is about to detach.
            this.dependencies.library.saveWorkspace(this.view.world, this.tabs.snapshot(this.view));
        }
        this.disposed = true;
        this.listeners.clear();
        await this.room?.close();
        await Promise.all([this.files.dispose(), this.companion.dispose()]);
    }
    nextId() {
        return this.dependencies.nextId();
    }
    quality(choice: Quality) {
        this.graphics.choose(choice);
        this.publish({});
    }
    message(notice: string, noticeKind?: StudioView['noticeKind']) {
        this.publish({ notice, noticeKind });
    }
    released?: string | {
        readonly visit: string;
        readonly action?: 'Become' | 'Ashore' | 'Visit' | 'Nearby';
        readonly wake?: PartPose;
    };
    takeRelease() {
        const released = this.released;
        this.released = undefined;
        return released;
    }
    drawTool(drawTool: StudioView['drawTool']) {
        this.publish({ drawTool });
    }
    get draftMatchesDrawing() {
        const { world, draft, draftSource } = this.view;
        return !!draft && jsonEquals(draftSource, world.sketch);
    }
    brush(brush: StudioView['brush']) {
        this.publish({ brush });
    }
    dragBrush(dragBrush: StudioView['dragBrush']) {
        this.publish({ dragBrush }, 'transient');
    }
    ink(ink: number) {
        this.publish({ ink });
    }
    tool(tool: BuildTool) {
        this.publish({ tool, notice: '' });
    }
    terrainTool(terrainTool?: TerrainTool) {
        this.publish({ terrainTool });
    }
    partTool(partTool?: PartTool) {
        this.publish({ partTool });
    }
}
