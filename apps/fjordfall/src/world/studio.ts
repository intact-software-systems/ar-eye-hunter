import { adjacentCell, AREA, computeVolume, type SceneHit, type Sketch } from '../drawing/extrusion.ts';
import type { RoomChange } from '../multiplayer/room-edits.ts';
import type { RoomSession } from '../multiplayer/room-session.ts';
import { computeSketchEdit, type PartTool } from '../parts/part-selection.ts';
import type { RuleAction } from '../rules/object-rule.ts';
import type { TerrainTool } from '../terrain/terrain-editor.tsx';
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
import { StudioFiles } from './studio-files.ts';
import {
    computePlacementPreview,
    editView,
    openStudioView,
    receiveRoomView,
    updateStudioView,
    type BuildTool,
    type StudioMode,
    type StudioView
} from './studio-view.ts';
import { validateWorld } from './world-file.ts';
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
    private solo?: { view: StudioView; past: FjordWorld[]; future: FjordWorld[]; };
    private past: FjordWorld[] = [];
    private future: FjordWorld[] = [];
    readonly files: StudioFiles;
    private disposed = false;
    constructor(dependencies: Studio.Dependencies) {
        this.dependencies = dependencies;
        this.files = new StudioFiles(dependencies, this.snapshot, (change) => {
            if (change.world) {
                this.past = [];
                this.future = [];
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
        return this.past.length > 0;
    }
    get canRedo() {
        return this.future.length > 0;
    }
    get selection() {
        return this.view.world.objects.find((item) => item.id === this.view.selected);
    }
    get sketch() {
        return this.selection?.sketch ?? this.view.world.sketch;
    }
    private publish(change: Partial<StudioView>) {
        if (this.disposed) {
            return;
        }
        this.view = updateStudioView(this.view, change);
        for (const listener of this.listeners) {
            listener();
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
        catch {
            this.publish({
                busy: false,
                notice: 'Cannot open room. Check the server, account, room code and drawing size.'
            });
            return;
        }
        if (this.disposed) {
            await room.close();
            return;
        }
        this.solo = { view, past: this.past, future: this.future };
        this.past = [];
        this.future = [];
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
            this.past = [];
            this.future = [];
        }
        this.publish(receiveRoomView(this.view, change));
    }
    async leave() {
        if (!this.room || !this.solo) {
            return;
        }
        const { view, past, future } = this.solo;
        const room = this.room;
        this.room = undefined;
        this.solo = undefined;
        this.publish({ busy: true });
        this.past = past;
        this.future = future;
        try {
            await room.close();
            this.publish(view);
        }
        catch {
            this.publish({ ...view, notice: 'Left the room locally. Server sign-out could not be confirmed.' });
        }
    }
    async dispose() {
        this.disposed = true;
        this.listeners.clear();
        await this.room?.close();
        await this.files.dispose();
    }
    nextId() {
        return this.dependencies.nextId();
    }
    message(notice: string) {
        this.publish({ notice });
    }
    pickTarget(action?: RuleAction, candidate = action?.target ?? '') {
        this.publish({ target: action ? { action, candidate } : undefined });
    }
    select(selected: string) {
        this.publish({ selected, pending: undefined, tool: 'Orbit', notice: '', invalid: '' });
    }
    tryObject(item: WorldObject, label: string) {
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
        this.publish({ mode: 'Build', testing: undefined });
        if (keep) {
            this.commit(testing.world);
        }
    }
    mode(mode: StudioMode) {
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
        this.publish({ mode, pending: undefined, tool: 'Orbit', notice: '', invalid: '' });
    }
    ink(ink: number) {
        this.publish({ ink });
    }
    tool(tool: BuildTool) {
        this.publish({ tool, notice: '' });
    }
    private accept(world: FjordWorld) {
        this.room?.edits.edit(world);
        this.publish(editView(this.view, world));
        if (!this.room) {
            void this.files.save();
        }
    }
    commit(world: FjordWorld) {
        if (this.room?.offline || this.view.busy || this.view.mode === 'Play') {
            return false;
        }
        const issues = validateWorld(world);
        if (issues.length) {
            this.message(issues[0]);
            return false;
        }
        this.past.push(this.view.world);
        this.past.splice(0, Math.max(0, this.past.length - 50));
        this.future.length = 0;
        this.accept(world);
        return true;
    }
    history(redo: boolean) {
        if (this.room?.offline || this.view.mode === 'Play') {
            return;
        }
        const previous = (redo ? this.future : this.past).pop();
        if (!previous) {
            return;
        }
        (redo ? this.past : this.future).push(this.view.world);
        this.accept(previous);
        this.tool('Orbit');
    }
    terrainTool(terrainTool?: TerrainTool) {
        this.publish({ terrainTool });
    }
    partTool(partTool?: PartTool) {
        this.publish({ partTool });
    }
    update(item: WorldObject) {
        const original = this.view.world.objects.find((other) => other.id === item.id);
        if (original?.parts && original.sketch !== item.sketch) {
            const changed = computeSketchEdit(original, item.sketch);
            if (!changed) {
                this.message('Unlock or show the part to edit these blocks.');
                return false;
            }
            item = { ...item, parts: changed.parts };
        }
        return this.commit(replaceObject(this.view.world, item));
    }
    paint(sketch: Sketch) {
        const item = this.selection;
        return item ? this.update({ ...item, sketch }) : this.commit({ ...this.view.world, sketch });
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
        this.paint({ ...sketch, overrides: { ...sketch.overrides, [index]: tool === 'Remove' ? 0 : ink } });
    }
    remove() {
        this.commit(deleteObject(this.view.world, this.view.selected));
    }
    beginCopy(item: WorldObject) {
        this.publish({ mode: 'Build', placement: 'copy', tool: 'Move', notice: '' });
        this.preview(item);
    }
    beginPlacement(kind: PlacementKind) {
        const { world } = this.view;
        const item = this.selection;
        if (kind === 'new' && !computeVolume(world.sketch).count) {
            this.message('Draw a shape before making it 3D.');
            return;
        }
        const id = this.dependencies.nextId();
        const pending = kind === 'new' || !item ? createObject(world, id, { x: 0, z: 7.6 }) : kind === 'move'
            ? item
            : { ...item, id, name: item.name.slice(0, 42) + ' copy', x: item.x + 2 };
        this.publish({ mode: 'Build', placement: kind, tool: 'Move', notice: '' });
        this.preview(pending);
    }
    preview(pending: WorldObject) {
        this.publish(computePlacementPreview(this.view.world, this.view.placement, pending));
    }
    placeAt(point: GroundPoint) {
        if (this.view.pending) {
            this.preview({ ...this.view.pending, ...point });
        }
    }
    place() {
        const { pending } = this.view;
        if (pending && this.commit(placeObject(this.view.world, pending, this.view.placement))) {
            this.select(pending.id);
        }
    }
}
