import { adjacentCell, AREA, computeVolume, type Sketch } from '../drawing/extrusion.ts';
import type { SceneHit } from '../drawing/extrusion.ts';
import type { RuleAction } from '../rules/object-rule.ts';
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
import { inspectWorld, readWorldFile, validateWorld } from './world-file.ts';
import type { WorldLibrary } from './world-library.ts';

export type StudioMode = 'Draw' | 'Build' | 'Play';
export type BuildTool = 'Orbit' | 'Add' | 'Remove' | 'Paint' | 'Move';
export interface StudioView {
    readonly world: FjordWorld;
    readonly worlds: readonly FjordWorld[];
    readonly target: { action: RuleAction; candidate: string; } | undefined;
    readonly selected: string;
    readonly mode: StudioMode;
    readonly tool: BuildTool;
    readonly ink: number;
    readonly notice: string;
    readonly status: WorldLibrary.Status;
    readonly busy: boolean;
    readonly placement: PlacementKind;
    readonly pending: WorldObject | undefined;
    readonly invalid: string;
}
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
    private readonly past: FjordWorld[] = [];
    private readonly future: FjordWorld[] = [];
    private importSequence = 0;
    private disposed = false;
    constructor(dependencies: Studio.Dependencies) {
        this.dependencies = dependencies;
        const world = dependencies.library.create();
        this.view = {
            world,
            worlds: [],
            target: undefined,
            selected: '',
            mode: 'Draw',
            tool: 'Orbit',
            ink: 3,
            notice: '',
            status: 'Saved',
            busy: true,
            placement: 'new',
            pending: undefined,
            invalid: ''
        };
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
        const clearTarget = change.world || change.mode || change.tool || change.selected !== undefined;
        this.view = { ...this.view, target: clearTarget ? undefined : this.view.target, ...change };
        for (const listener of this.listeners) {
            listener();
        }
    }
    async start() {
        try {
            const worlds = await this.dependencies.library.readSlots();
            if (this.disposed) {
                return;
            }
            const world = worlds[0] ?? this.view.world;
            this.publish({ worlds, world, busy: false, mode: world.objects.length ? 'Build' : 'Draw' });
        }
        catch {
            this.publish({
                status: 'Retry',
                busy: false,
                notice: 'Local storage unavailable. Export a file to keep your work.'
            });
        }
    }
    async dispose() {
        this.disposed = true;
        this.listeners.clear();
        await this.dependencies.library.dispose();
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
    mode(mode: StudioMode) {
        if (mode === 'Play') {
            const issues = validateWorld(this.view.world);
            if (issues.length) {
                this.message(issues[0]);
                return;
            }
        }
        this.publish({ mode, pending: undefined, tool: 'Orbit', notice: '', invalid: '' });
    }
    ink(ink: number) {
        this.publish({ ink });
    }
    tool(tool: BuildTool) {
        this.publish({ tool, notice: '' });
    }
    save() {
        const { world } = this.view;
        return this.dependencies.library.save(world, (status) => this.reportSave(world, status));
    }
    private reportSave(world: FjordWorld, status: WorldLibrary.Status) {
        const worlds = status === 'Saved'
            ? [world, ...this.view.worlds.filter((item) => item.id !== world.id)]
            : this.view.worlds;
        this.publish({
            status,
            worlds,
            notice: status === 'Conflict'
                ? 'Changed in another tab. Export your edits before reloading.'
                : this.view.notice
        });
    }
    private accept(world: FjordWorld) {
        const selected = world.objects.some((item) => item.id === this.view.selected) ? this.view.selected : '';
        this.publish({ world, selected, notice: '', pending: undefined, invalid: '' });
        void this.save();
    }
    commit(world: FjordWorld) {
        if (this.view.busy || this.view.mode === 'Play') {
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
        const previous = (redo ? this.future : this.past).pop();
        if (!previous) {
            return;
        }
        (redo ? this.past : this.future).push(this.view.world);
        this.accept(previous);
        this.tool('Orbit');
    }
    update(item: WorldObject) {
        return this.commit(replaceObject(this.view.world, item));
    }
    paint(sketch: Sketch) {
        const item = this.selection;
        return item ? this.update({ ...item, sketch }) : this.commit({ ...this.view.world, sketch });
    }
    sculpt(hit: SceneHit) {
        const { tool, ink } = this.view;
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
        const result = inspectWorld(placeObject(this.view.world, pending, this.view.placement));
        if (!result.world) {
            this.message(result.issues[0]);
            return;
        }
        this.publish({ pending, invalid: result.issues[0] ?? '', notice: '' });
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
    async switchWorld(destination: FjordWorld | string) {
        if (this.view.busy || this.view.status !== 'Saved') {
            return;
        }
        this.publish({ busy: true });
        const world = await this.dependencies.library.openWorld(destination);
        if (!world) {
            this.publish({ busy: false, notice: 'Cannot open this world. Check available storage.' });
            return;
        }
        this.past.length = 0;
        this.future.length = 0;
        this.publish({
            world,
            worlds: [world, ...this.view.worlds.filter((item) => item.id !== world.id)],
            mode: world.objects.length ? 'Build' : 'Draw',
            busy: false
        });
        this.select('');
    }
    newWorld() {
        return this.switchWorld(this.dependencies.library.create());
    }
    async import(file: File) {
        const sequence = ++this.importSequence;
        const current = this.view;
        const result = await readWorldFile(file, this.dependencies.nextId());
        if (this.disposed || sequence !== this.importSequence || this.view !== current) {
            return;
        }
        if (result.right) {
            await this.switchWorld(result.right);
        }
        else {
            this.message(result.left ?? 'Invalid world');
        }
    }
}
