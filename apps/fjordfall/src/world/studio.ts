import { jsonEquals } from '@shared/repository/state-utils.ts';
import { CompanionChoice } from './companion-choice.ts';

import {
    adjacentCell,
    AREA,
    computeVolume,
    MAX_DEPTH,
    type SceneHit,
    type Sketch
} from '../drawing/extrusion.ts';
import { protectedPartIssue, remapPresetMounts } from '../drawing/reconcile-creation.ts';
import { copyWorld } from '../library/copy-world.ts';
import { isVersion, type LibraryVersion } from '../library/library-version.ts';
import { RoomCopies } from '../library/room-copies.ts';
import { isWorkingDraft, type WorkingDraft } from '../library/working-drafts.ts';
import { moveFacePaint, toDrawing } from '../materials/face-paint.ts';
import type { RoomChange } from '../multiplayer/room-edits.ts';
import type { RoomSession } from '../multiplayer/room-session.ts';
import { RoomAdmissionError } from '../multiplayer/world-packet.ts';
import { computeSketchEdit, type PartTool } from '../parts/part-selection.ts';
import { createTestCourse } from '../play/test-course.ts';
import type { RuleAction } from '../rules/object-rule.ts';
import { GraphicsQuality, type Quality } from '../scene/graphics-quality.ts';
import type { TerrainTool } from '../terrain/terrain-editor.tsx';
import {
    collectionPlacement,
    duplicateCreations,
    moveSource,
    placementWorld,
    transformCollection
} from './collection.ts';
import {
    createObject,
    deleteObject,
    placeObject,
    replaceObject,
    type FjordWorld,
    type GroundPoint,
    type PlacementKind,
    type WorldObject
} from './fjord-world.ts';
import { groupCreations, ungroupCreations } from './group-creations.ts';
import { createPlacementDraft } from './release-creation.ts';
import {
    prepareCopy,
    previewBlockRepair,
    previewRevision,
    resolveMountRepairs,
    type MountRepairs,
    type RevisionPreview
} from './revision-preview.ts';
import {
    attachCreations,
    snapPlacement,
    type Snap
} from './snap.ts';
import { StudioFiles } from './studio-files.ts';
import {
    computePlacementPreview,
    editView,
    openStudioView,
    receiveRoomView,
    updateStudioView,
    workspaceChanged,
    type BuildTool,
    type StudioMode,
    type StudioView
} from './studio-view.ts';
import { fitsDraftWorkspace, fitsRevisionPreview } from './workspace-slot.ts';
import { withPlacement, Workspaces } from './workspaces.ts';
import { inspectWorld, validateWorld } from './world-file.ts';
import type { WorldLibrary } from './world-library.ts';

export namespace Studio {
    export interface Dependencies {
        readonly library: WorldLibrary;
        readonly nextId: () => string;
    }
}
export class Studio {
    private readonly dependencies: Studio.Dependencies;
    private readonly listeners = new Set<() => void>();
    private view: StudioView;
    room?: RoomSession;
    gridSnap = false;
    private solo?: { view: StudioView; tabs: Workspaces; copies: RoomCopies; };
    private tabs = new Workspaces();
    private draftSave?: Promise<string>;
    readonly companion = new CompanionChoice();
    readonly files: StudioFiles;
    private disposed = false;
    readonly graphics = new GraphicsQuality();
    private requesting = false;
    private archiving = false;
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
    get sketch() {
        return this.selection?.sketch ?? this.view.world.sketch;
    }
    private publish(change: Partial<StudioView>, workspace: 'save' | 'transient' = 'save') {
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
    private saveWorkspace() {
        const { world } = this.view;
        if (!this.view.worlds.length) {
            void this.files.save();
            return;
        }
        const save = this.dependencies.library.saveWorkspace(world, this.tabs.snapshot(this.view));
        if (save) {
            this.draftSave = save;
            this.view = { ...this.view, draftSaving: true };
            void save.then((draftNotice) => {
                if (this.draftSave !== save) {
                    return;
                }
                if (this.solo) {
                    this.solo.view = { ...this.solo.view, draftSaving: false, draftNotice };
                }
                else if (this.view.world.id === world.id) {
                    this.publish({ draftSaving: false, draftNotice });
                }
            });
        }
    }
    async join(open: (world: FjordWorld) => Promise<RoomSession>) {
        const view = this.view;
        if (view.busy || view.status !== 'Saved' || this.room) {
            return;
        }
        this.publish({ busy: true });
        let room: RoomSession;
        try {
            room = await open(view.world);
        }
        catch (error) {
            this.publish({
                busy: false,
                notice: error instanceof RoomAdmissionError
                    ? error.message
                    : 'Cannot open room. Check the server, account, room code and drawing size.'
            });
            return;
        }
        if (this.disposed) {
            await room.close();
            return;
        }
        this.solo = { view: { ...this.view, busy: false }, tabs: this.tabs, copies: new RoomCopies() };
        this.tabs = new Workspaces('room');
        this.room = room;
        room.attach((change) => {
            if (this.room === room) {
                this.receive(change);
            }
        });
        this.publish(openStudioView(room.head.world, !!room.play));
    }
    private receive(change: RoomChange) {
        if (change.resetHistory) {
            this.tabs.resetSharedHistory();
        }
        else if (change.peerEdit) {
            this.tabs.observePeerEdit(change.peerEdit);
            if (!change.world) {
                return;
            }
        }
        else if (change.world) {
            this.tabs.observeDrawing(this.view.world.sketch, change.world.sketch);
        }
        const next = receiveRoomView(this.view, change);
        const submitted = this.tabs.submittedDraft;
        if (submitted && change.world && !this.room?.edits.saving) {
            this.tabs.submittedDraft = undefined;
            if (change.world.objects.some((item) => jsonEquals(item, submitted))) {
                this.publish({ ...next, ...this.tabs.finishCreation() });
                return;
            }
        }
        this.publish(next);
    }
    get roomCopyStatus() {
        return this.room && this.solo?.copies.status(this.room.head.revision);
    }
    get roomCopyNotice() {
        return this.solo?.copies.notice;
    }
    async saveRoomCopy() {
        const { room, solo } = this;
        if (!solo || !room || room.edits.saving || this.disposed) {
            return;
        }
        const saving = solo.copies.save(room.head, this.dependencies);
        this.publish({});
        await saving;
        if (this.room === room) {
            this.publish({});
        }
    }
    async leave() {
        if (!this.room || !this.solo) {
            return;
        }
        const solo = this.solo;
        const room = this.room;
        this.room = undefined;
        this.publish({ busy: true });
        this.tabs = solo.tabs;
        await solo.copies.pending;
        if (solo.copies.worlds.length) {
            solo.view = { ...solo.view, worlds: [...solo.view.worlds, ...solo.copies.worlds] };
        }
        try {
            await room.close();
            this.publish(solo.view);
        }
        catch {
            this.publish({ ...solo.view, notice: 'Left the room locally. Server sign-out could not be confirmed.' });
        }
        this.solo = undefined;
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
    message(notice: string) {
        this.publish({ notice });
    }
    pickTarget(action?: RuleAction, candidate = action?.target ?? '') {
        this.publish({ target: action ? { action, candidate } : undefined });
    }
    select(selected: string) {
        if (this.view.mode === 'Create') {
            return;
        }
        this.publish({ selected, pending: undefined, tool: 'Orbit', notice: '', invalid: '' });
    }
    multi(ids?: readonly string[]) {
        this.publish({ multi: ids });
    }
    group(ids: readonly string[], anchor: string) {
        const result = groupCreations(this.view, ids, anchor);
        if (!result.world) {
            this.message(result.issue);
            return false;
        }
        if (!this.commit(result.world)) {
            return false;
        }
        this.select(anchor);
        return true;
    }
    ungroup() {
        const anchor = this.selection?.group;
        const { world, mode, pending } = this.view;
        if (!anchor || mode !== 'Build' || pending) {
            return false;
        }
        return this.commit(ungroupCreations(world, anchor));
    }
    tryObject(item: WorldObject, label: string) {
        if (this.view.mode === 'Create' && this.view.draft?.id === item.id) {
            const check = inspectWorld(placeObject(this.view.world, item, this.view.editing ? 'move' : 'new'));
            if (!check.world) {
                this.message(check.issues[0]);
                return;
            }
            const world = createTestCourse(this.view.world, item);
            this.publish({ mode: 'Play', testing: { world, label, source: item.id, candidate: item }, notice: '' });
            return;
        }
        if (this.view.mode !== 'Build' || item.id !== this.selection?.id || this.view.pending) {
            return;
        }
        const world = replaceObject(this.view.world, item);
        const [issue] = validateWorld(world);
        if (issue) {
            this.message(issue);
            return;
        }
        this.publish({ mode: 'Play', testing: { world, label, source: item.id }, notice: '' });
    }
    finishTest(keep: boolean) {
        const testing = this.view.testing;
        if (!testing) {
            return;
        }
        if (testing.candidate) {
            this.publish({ mode: 'Create', testing: undefined });
            if (keep && testing.candidate !== this.view.draft) {
                this.update(testing.candidate);
            }
            return;
        }
        this.publish({ mode: 'Build', testing: undefined });
        if (keep) {
            this.commit(testing.world);
        }
    }
    linkPortal(object: string, world: string) {
        const view = this.view;
        if (
            this.room || view.mode !== 'Build' || view.busy || view.pending ||
            !view.world.objects.some((item) => item.id === object)
        ) {
            return;
        }
        if (world && (world === view.world.id || !view.worlds.some((slot) => slot.id === world))) {
            return;
        }
        const portals = view.portals.filter((link) => link.object !== object);
        if (world) {
            portals.push({ object, world });
        }
        this.publish({ portals });
    }
    async travel(object?: string) {
        const view = this.view;
        const destination = object === undefined
            ? view.returnWorld
            : view.portals.find((link) => link.object === object)?.world;
        if (destination && (!object || view.world.objects.some((item) => item.id === object))) {
            await this.travelTo(destination, object === undefined ? undefined : view.world.id);
        }
    }
    async visitCompanionHome() {
        const { bond } = this.companion.snapshot();
        const view = this.view;
        if (!bond || view.world.game) {
            return;
        }
        const home = view.worlds.find((world) => world.id === bond.world);
        if (home && !home.game && home.objects.some((item) => item.id === bond.object)) {
            await this.travelTo(home.id, view.world.id, bond.object);
        }
    }
    private async travelTo(destination: string, returnWorld: string | undefined, meet?: string) {
        const view = this.view;
        if (
            this.room || view.mode !== 'Play' || view.testing || view.busy || view.status !== 'Saved' ||
            destination === view.world.id
        ) {
            return;
        }
        if (view.draftSaving) {
            await this.draftSave;
        }
        if (
            this.disposed || this.room || this.view.world !== view.world || this.view.mode !== 'Play' ||
            this.view.testing || this.view.busy || this.view.draftSaving
        ) {
            return;
        }
        if (this.view.draftNotice) {
            this.message('Check the workspace warning before travelling.');
            return;
        }
        await this.files.switchWorld(destination, 'portal');
        if (this.disposed || this.view.world.id !== destination) {
            return;
        }
        if (meet && this.view.world.objects.some((item) => item.id === meet)) {
            this.released = { visit: meet };
        }
        this.publish({ ...this.tabs.open('Play', this.view), returnWorld });
    }
    private released?: string | { readonly visit: string; };
    takeRelease() {
        const released = this.released;
        this.released = undefined;
        return released;
    }
    mode(mode: StudioMode, released?: string) {
        if (mode === 'Create' && this.tabs.submittedDraft) {
            this.message('Waiting for the room to confirm placement.');
            return;
        }
        if (mode === 'Create' && !this.view.draft) {
            this.create();
            return;
        }
        if (this.view.editing && this.view.pending && mode !== 'Build') {
            this.select(this.view.selected);
        }
        if (mode === 'Play') {
            const issues = validateWorld(this.view.world);
            if (issues.length) {
                this.message(issues[0]);
                return;
            }
        }
        if (this.room && (mode === 'Play' || this.view.mode === 'Play')) {
            this.room.setPlaying(mode === 'Play');
            return;
        }
        this.released = released;
        this.publish(this.tabs.open(mode, this.view));
    }
    drawTool(drawTool: StudioView['drawTool']) {
        this.publish({ drawTool });
    }
    get draftMatchesDrawing() {
        const { world, draft, draftSource } = this.view;
        return !!draft && jsonEquals(draftSource, world.sketch);
    }
    create() {
        if (this.tabs.submittedDraft) {
            this.message('Waiting for the room to confirm placement.');
            return;
        }
        if (this.view.editing) {
            this.mode('Create');
            this.message('Finish editing this creation before making a new drawing 3D.');
            return;
        }
        const { world, draft } = this.view;
        if (!computeVolume(world.sketch).count) {
            this.message('Draw a shape before making it 3D.');
            return;
        }
        if (this.draftMatchesDrawing) {
            this.mode('Create');
            return;
        }
        if (draft) {
            this.publish({ revision: previewRevision(this.view, draft, world.sketch), notice: '' });
            return;
        }
        this.tabs.resetCreation();
        const item = createObject(world, this.nextId(), { x: 0, z: 7.6 });
        this.publish({
            ...this.tabs.open('Create', this.view),
            selected: item.id,
            draft: item,
            draftSource: world.sketch
        });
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
    private accept(world: FjordWorld, token?: string) {
        this.room?.edits.edit(world, token);
        this.publish(editView(this.view, world));
        if (!this.room) {
            void this.files.save();
        }
    }
    async saveRelease(release: WorldLibrary.Release) {
        const view = this.view;
        const here = release.target === view.world;
        const workspace = this.tabs.snapshot(view);
        if (here && workspace.pending) {
            this.message('Finish or cancel the placement in Build first.');
            return;
        }
        if (here) {
            const issue = this.tabs.worldIssue(view, { ...view.world, objects: [...view.world.objects, release.item] });
            if (issue) {
                this.message(issue);
                return;
            }
        }
        const current = () =>
            !this.disposed && !this.room && this.view.mode === 'Create' &&
            this.view.world === view.world && this.view.draft === view.draft;
        this.archiving = true;
        this.publish({ notice: 'Saving creation…' });
        try {
            const saved = await this.files.saveRelease(release, current, workspace);
            if (!saved || this.disposed) {
                return;
            }
            this.tabs.building.record({ world: release.target, expected: saved.world });
            if (here) {
                if (!current()) {
                    this.publish({ ...saved, notice: 'Copy saved. Your current edit is still open.' });
                    this.saveWorkspace();
                    return;
                }
                const build = this.tabs.open('Build', { ...view, world: saved.world });
                this.publish({ ...build, ...saved, selected: release.item.id, tool: 'Orbit' });
            }
            if (!saved.draftNotice && !saved.notice) {
                return saved.world;
            }
        }
        finally {
            this.archiving = false;
            this.publish({});
        }
    }
    commit(world: FjordWorld, token?: string) {
        return !this.archiving && this.commitEdit(world, token, this.view);
    }
    private commitEdit(world: FjordWorld, token: string | undefined, view: StudioView) {
        if (this.tabs.submittedDraft) {
            this.message('Wait for the room to confirm your draft before making another change.');
            return false;
        }
        if (this.room?.offline || this.view.busy || this.view.mode === 'Play') {
            return false;
        }
        const issue = this.tabs.worldIssue(view, world);
        if (issue) {
            this.message(issue);
            return false;
        }
        this.tabs.record(this.view, world);
        this.accept(world, token);
        return true;
    }
    history(redo: boolean) {
        if (this.archiving && this.view.mode !== 'Create') {
            return;
        }
        if (
            this.tabs.submittedDraft || (this.room?.offline && this.view.mode !== 'Create') || this.view.mode === 'Play'
        ) {
            return;
        }
        if (this.view.mode !== 'Create' && this.room?.edits.saving) {
            this.message('Wait for the room to save your edit, then try Undo or Redo again.');
            return;
        }
        const previous = this.tabs.step(this.view, redo);
        if (previous?.world) {
            this.accept(previous.world);
            this.tool('Orbit');
        }
        else if (previous) {
            this.publish(previous);
        }
    }
    terrainTool(terrainTool?: TerrainTool) {
        this.publish({ terrainTool });
    }
    partTool(partTool?: PartTool) {
        this.publish({ partTool });
    }
    update(item: WorldObject) {
        const original = this.view.mode === 'Create'
            ? this.view.draft
            : this.view.world.objects.find((other) => other.id === item.id);
        if (original?.id !== item.id) {
            return false;
        }
        if (original?.parts && original.sketch !== item.sketch) {
            const changed = computeSketchEdit(original, item.sketch);
            if (!changed) {
                this.message('Unlock or show the part to edit these blocks.');
                return false;
            }
            item = { ...item, parts: changed.parts };
        }
        return this.writeItem(original, remapPresetMounts(original, item));
    }
    reshape(item: WorldObject) {
        const original = this.selection;
        if (!original || original.id !== item.id || this.view.pending) {
            return false;
        }
        const issue = protectedPartIssue(original, item);
        if (issue) {
            this.message(issue);
            return false;
        }
        return this.writeItem(original, item);
    }
    private stageRepair(original: WorldObject, item: WorldObject) {
        const revision = previewBlockRepair(this.view, original, item);
        if (revision) {
            this.publish({ revision, notice: '' });
        }
        return !!revision;
    }
    private fitsDraft(draft: WorldObject, source = this.view.draftSource) {
        if (this.room) {
            return true;
        }
        const workspace = { ...this.tabs.snapshot(this.view), draftSource: source ?? null };
        if (fitsDraftWorkspace(workspace, this.view.world.id, draft)) {
            return true;
        }
        this.message('Saving or placing this draft would exceed 4 MiB.');
        return false;
    }
    private writeItem(original: WorldObject, item: WorldObject) {
        if (this.stageRepair(original, item)) {
            return false;
        }
        if (this.view.mode === 'Create') {
            const preview = inspectWorld(placeObject(this.view.world, item, this.view.editing ? 'move' : 'new'));
            if (!preview.world || !computeVolume(item.sketch).count) {
                this.message(preview.issues[0] ?? 'Keep at least one block.');
                return false;
            }
            if (!this.fitsDraft(item)) {
                return false;
            }
            this.tabs.recordCreation(this.view);
            this.publish({ draft: item, notice: '' });
            return true;
        }
        return this.commit(replaceObject(this.view.world, item));
    }
    paint(sketch: Sketch) {
        const item = this.selection;
        return item ? this.update({ ...item, sketch }) : this.commit({ ...this.view.world, sketch });
    }
    depth(depth: number) {
        const item = this.view.pending ?? this.selection;
        if (!item || item.sketch.depth === depth || !Number.isInteger(depth) || depth < 1 || depth > MAX_DEPTH) {
            return;
        }
        const revision = previewRevision(this.view, item, depth);
        if (revision.destructive || revision.blocked) {
            this.publish({ revision, notice: '' });
            return;
        }
        this.applyRevision(revision);
    }
    async resolveRevision(choice: 'update' | 'copy' | 'cancel', repairs: MountRepairs = {}) {
        const staged = this.view.revision;
        if (!staged || staged.saving) {
            return;
        }
        if (choice === 'cancel') {
            this.publish({ revision: undefined, notice: '' });
            return;
        }
        const source = this.view.pending ?? (staged.kind === 'Redraw' ? this.view.draft : this.selection);
        if (source !== staged.before || this.view.busy || this.archiving) {
            this.message('Check the current drawing before changing it.');
            return;
        }
        const revision = resolveMountRepairs(this.view, staged, repairs);
        if (!revision) {
            this.message('Pick a free side for each loose part or remove it.');
            return;
        }
        if (choice === 'update' && !revision.blocked) {
            this.applyRevision(revision);
        }
        if (choice === 'copy' && revision.canCopy && this.view.draft) {
            await this.copyRevision(staged, revision);
        }
    }
    private async copyRevision(staged: RevisionPreview, resolved: RevisionPreview) {
        const copy = prepareCopy(this.view, resolved, this.dependencies.nextId);
        if (!copy.draft) {
            this.message(copy.error ?? 'Could not copy this creation.');
            return;
        }
        const draftSource = staged.kind === 'Redraw' ? this.view.world.sketch : this.view.draftSource;
        if (!this.fitsDraft(copy.draft, draftSource)) {
            return;
        }
        const saving = { ...staged, saving: true };
        this.publish({ revision: saving, notice: '' });
        const result = await this.files.saveVersion(copy.version);
        if (this.view.revision !== saving || this.disposed) {
            return;
        }
        if (!result.right) {
            this.publish({ revision: staged, notice: result.left! });
            return;
        }
        this.tabs.resetCreation();
        this.publish({
            ...this.tabs.open('Create', this.view),
            draft: copy.draft,
            draftCopyOf: staged.before.id,
            selected: copy.draft.id,
            draftSource,
            notice: 'Original saved in My library under ' + copy.version.folder + '.'
        });
    }
    private applyRevision({ after, kind }: RevisionPreview) {
        const { draft, world, pending } = this.view;
        if (pending) {
            this.preview(after);
            return;
        }
        if (draft && draft.id === after.id && (kind === 'Redraw' || this.view.mode === 'Create')) {
            const draftSource = kind === 'Redraw' ? world.sketch : this.view.draftSource;
            if (!this.fitsDraft(after, draftSource)) {
                return;
            }
            this.tabs.recordCreation(this.view);
            this.publish({
                ...this.tabs.open('Create', this.view),
                draft: after,
                draftSource,
                partTool: undefined
            });
            return;
        }
        if (this.commit(replaceObject(world, after))) {
            this.partTool();
        }
    }
    sculpt(hit: SceneHit) {
        const { tool, ink } = this.view;
        if (tool === 'Camera' && this.selection) {
            this.update({ ...this.selection, camera: { block: hit.block, yaw: 0, pitch: 0 } });
            this.tool('Orbit');
            return;
        }
        if (tool !== 'Add' && tool !== 'Remove' && tool !== 'Paint') {
            return;
        }
        const sketch = this.sketch;
        const index = tool === 'Add' ? adjacentCell(hit.block, hit.face) : hit.block;
        if (index < 0 || index >= AREA * sketch.depth) {
            this.message('Outside the grid. Increase depth or choose a different face.');
            return;
        }
        const next = { ...sketch, overrides: { ...sketch.overrides, [index]: tool === 'Remove' ? 0 : ink } };
        this.paint(
            tool === 'Remove' && (next.faceInks || next.faceFinishes)
                ? moveFacePaint(next, computeVolume(next).cells, (block) => block)
                : next
        );
    }
    remove() {
        this.commit(deleteObject(this.view.world, this.view.selected));
    }
    async editCreation() {
        const item = this.selection;
        if (!item || this.view.mode !== 'Build' || this.view.pending || this.tabs.submittedDraft) {
            return;
        }
        if (this.view.editing) {
            this.mode('Create');
            this.message('Finish the current edit first.');
            return;
        }
        const room = this.room;
        if (room) {
            if (this.requesting || room.edits.saving) {
                this.message('Wait for the current edit to finish.');
                return;
            }
            this.requesting = true;
            const granted = await room.leases.acquire(item).catch(() => false);
            this.requesting = false;
            if (this.room !== room || this.disposed) {
                return;
            }
            if (!granted) {
                this.message('Editing unavailable. Check permissions or try again shortly.');
                return;
            }
            if (
                this.view.mode !== 'Build' || this.view.pending || !this.selection || !jsonEquals(this.selection, item)
            ) {
                room.leases.release();
                return;
            }
        }
        this.publish(this.tabs.editCreation(this.view, item));
    }
    cancelEdit() {
        const { editing, world } = this.view;
        if (!editing || this.tabs.submittedDraft) {
            return;
        }
        this.publish({
            ...this.tabs.open('Build', this.view),
            ...this.tabs.finishCreation(),
            pending: undefined,
            selected: world.objects.some((item) => item.id === editing.id) ? editing.id : '',
            tool: 'Orbit',
            invalid: ''
        });
    }
    applyChanges() {
        const { editing, draft, world, mode } = this.view;
        if (!editing || !draft || mode !== 'Create') {
            return;
        }
        const current = world.objects.find((item) => item.id === editing.id);
        if (!current || !jsonEquals(current, editing)) {
            this.message('The original changed or was removed. Save as new or cancel this edit.');
            return;
        }
        if (this.room && !this.room.leases.token(editing.id)) {
            this.message('Editing access expired. Save as new or cancel this edit.');
            return;
        }
        this.placeRevision(withPlacement(draft, editing), 'move');
    }
    saveAsNew() {
        const { editing, draft, world, mode } = this.view;
        if (!editing || !draft || mode !== 'Create') {
            return;
        }
        const { group, ...source } = draft;
        const copy = duplicateCreations(world.id, [source], this.dependencies.nextId);
        if (!copy.right) {
            this.message(copy.left!);
            return;
        }
        this.placeRevision(copy.right.objects[0], 'copy');
    }
    private placeRevision(item: WorldObject, placement: 'copy' | 'move') {
        if (this.room?.offline || this.view.busy || this.tabs.submittedDraft) {
            this.message('Wait for the connection before placing your changes.');
            return;
        }
        const preview = computePlacementPreview(this.view.world, placement, { pending: item });
        if (!preview.pending) {
            this.publish(preview);
            return;
        }
        const inPlace = placement === 'move' && !preview.invalid;
        const revision = { placement, selected: placement === 'move' ? item.id : '', pending: preview.pending };
        if (
            !this.room && !inPlace &&
            !fitsRevisionPreview(this.tabs.snapshot(this.view), this.view.world.id, revision)
        ) {
            this.message('The placement preview would exceed 4 MiB. Undo an edit or clear some face finishes.');
            return;
        }
        this.publish({
            ...this.tabs.open('Build', this.view),
            ...preview,
            ...revision,
            tool: 'Move',
            partTool: undefined
        }, inPlace ? 'transient' : 'save');
        if (inPlace) {
            this.place();
        }
    }
    beginCopy(item: WorldObject) {
        this.beginCollection([item]);
    }
    beginCollection(items: readonly WorldObject[]) {
        this.publish(this.tabs.beginCollection(this.view, items));
    }
    beginPlacement(kind: PlacementKind) {
        if (this.view.editing) {
            this.message('Finish editing in Create before starting another placement.');
            return;
        }
        if (kind === 'new') {
            if (this.view.mode !== 'Create') {
                this.create();
            }
            if (this.view.mode === 'Create') {
                this.publish(this.tabs.beginPlacement(this.view));
            }
            return;
        }
        const item = this.selection;
        if (!item || this.view.mode !== 'Build') {
            return;
        }
        const { world } = this.view;
        const members = moveSource(world, item);
        if (kind === 'copy') {
            const copy = duplicateCreations(world.id, members, this.dependencies.nextId);
            if (!copy.right) {
                this.message(copy.left!);
            }
            else if (item.group) {
                this.beginCollection(copy.right.objects);
            }
            else {
                const clone = { ...copy.right.objects[0], name: item.name.slice(0, 42) + ' copy' };
                this.beginCopy(withPlacement(clone, { ...clone, x: item.x + 2 }));
            }
            return;
        }
        const proposal = item.group ? collectionPlacement(members) : { pending: item };
        const preview = computePlacementPreview(world, kind, proposal);
        this.publish({ selected: proposal.pending.id, placement: kind, tool: 'Move', ...preview });
    }
    preview(pending: WorldObject) {
        const { world, placement, draft, pending: original } = this.view;
        if (original?.id === pending.id && original.sketch !== pending.sketch) {
            const issue = protectedPartIssue(original, pending);
            if (issue) {
                this.message(issue);
                return;
            }
            if (this.stageRepair(original, pending)) {
                return;
            }
        }
        const proposal = original
            ? transformCollection({ pending: original, companions: this.view.companions }, pending)
            : { pending };
        const preview = computePlacementPreview(world, placement, proposal);
        const changed = preview.pending && draft?.id === pending.id && draft.sketch !== pending.sketch
            ? withPlacement(pending, draft)
            : undefined;
        if (preview.pending && !this.room && original?.sketch !== pending.sketch) {
            const state = this.tabs.snapshot(this.view);
            const workspace = { ...state, draft: changed ?? state.draft, companions: preview.companions };
            if (
                !fitsRevisionPreview(workspace, world.id, {
                    placement,
                    selected: this.view.selected,
                    pending: preview.pending
                })
            ) {
                this.message('The placement preview would exceed 4 MiB.');
                return;
            }
        }
        if (changed) {
            this.tabs.recordCreation(this.view);
            this.publish({ ...preview, draft: changed });
            return;
        }
        this.publish(preview);
    }
    cancelPlacement() {
        const { draft, pending, selected } = this.view;
        this.select(selected);
        if (this.view.editing || (draft && draft.id === pending?.id)) {
            this.mode('Create');
        }
    }
    placeAt(point: GroundPoint) {
        if (this.view.pending) {
            this.preview({ ...this.view.pending, ...point });
        }
    }
    openDraftCopy(entry: LibraryVersion | WorkingDraft, links: ReadonlyMap<string, string>) {
        const view = this.view;
        if (view.draftNotice) {
            return 'Check the workspace warning first, or open a new world.';
        }
        if (
            this.room || view.busy || view.status !== 'Saved' || view.mode === 'Play' || view.draft ||
            this.tabs.snapshot(view).pending ||
            view.world.sketch.layers || view.world.sketch.grid.some(Boolean) ||
            Object.keys(view.world.sketch.overrides).length
        ) {
            return 'Finish your current drawing or placement first, or open a new world.';
        }
        if (entry.kind === 'Autosave' ? !isWorkingDraft(entry) : entry.kind !== 'Draft' || !isVersion(entry)) {
            return 'Choose a valid draft.';
        }
        const result = copyWorld(entry.world, links, this.dependencies.nextId);
        if (!result.right) {
            return result.left!;
        }
        const item = entry.kind === 'Autosave'
            ? result.right.objects[0]
            : { ...result.right.objects[0], libraryVersion: entry.id };
        const sketch = entry.world.sketch.grid.some(Boolean) ? entry.world.sketch : toDrawing(item.sketch);
        const world = { ...view.world, sketch };
        const check = inspectWorld(placeObject(world, item, 'new'));
        if (!check.world) {
            return check.issues[0];
        }
        if (!this.commit(world)) {
            return this.view.notice || 'Cannot open this drawing.';
        }
        this.tabs.resetCreation();
        this.publish({ ...this.tabs.open('Create', this.view), selected: item.id, draft: item, draftSource: sketch });
        return '';
    }
    get savingPlacement() {
        return this.archiving;
    }
    async confirmPlacement(attachment?: Snap) {
        const { pending, placement, world, draft, invalid, draftSource } = this.view;
        if (!pending || invalid || this.archiving || this.view.busy) {
            return;
        }
        if (attachment) {
            const aligned = snapPlacement(world, { pending, companions: this.view.companions }, attachment);
            if (typeof aligned === 'string') {
                this.message(aligned);
                return;
            }
            if (
                Math.abs(aligned.x - pending.x) > 1e-8 || Math.abs(aligned.z - pending.z) > 1e-8 ||
                Math.abs(aligned.height - (pending.height ?? 0)) > 1e-8
            ) {
                this.message('Preview the snap again before attaching.');
                return;
            }
        }
        if (this.room || placement !== 'new') {
            this.commitPlacement(attachment?.target);
            return;
        }
        if (!draft || draft.id !== pending.id || !draftSource || !jsonEquals(world.sketch, draftSource)) {
            this.message('The drawing changed. Open Draw and try Make 3D again.');
            return;
        }
        const current = () =>
            !this.disposed && !this.room && !this.view.busy && this.view.mode === 'Build' &&
            this.view.pending === pending && this.view.world === world && this.view.draft === draft;
        this.archiving = true;
        this.publish({});
        try {
            const saved = await this.files.writeVersion(
                createPlacementDraft(draft, draftSource, this.nextId()),
                { current, sourceVersion: draft.libraryVersion }
            );
            if (!current()) {
                return;
            }
            if (!saved.right) {
                this.message(saved.left! + ' Your draft is still here. Try placing it again.');
                return;
            }
            this.publish({ pending: { ...pending, libraryVersion: saved.right.id } });
            this.commitPlacement(attachment?.target);
        }
        finally {
            this.archiving = false;
            this.publish({});
        }
    }
    place() {
        if (!this.archiving) {
            this.commitPlacement();
        }
    }
    private commitPlacement(target?: WorldObject) {
        const { pending, editing, draft, world, placement } = this.view;
        if (!pending) {
            return;
        }
        if (editing && placement === 'move' && !world.objects.some((item) => jsonEquals(item, editing))) {
            this.message('The original changed. Return to Create to save as new.');
            return;
        }
        const token = editing && placement === 'move' ? this.room?.leases.token(editing.id) : undefined;
        if (editing && placement === 'move' && this.room && !token) {
            this.message('Editing access expired. Return to Create and save as new.');
            return;
        }
        const placed = placementWorld(world, placement, { pending, companions: this.view.companions });
        const next = target ? attachCreations(placed, pending, target) : placed;
        const view = target ? { ...this.view, pending: next.objects.find((o) => o.id === pending.id) } : this.view;
        if (!this.commitEdit(next, token, view)) {
            return;
        }
        if (editing || draft?.id === pending.id) {
            if (this.room) {
                this.tabs.submittedDraft = view.pending;
            }
            else {
                this.publish(this.tabs.finishCreation());
            }
        }
        this.select(pending.id);
    }
}
