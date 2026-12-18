import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import type { LibraryVersion } from '../library/library-version.ts';
import { readWorkingDrafts } from '../library/working-drafts.ts';
import {
    createWorld,
    type FjordWorld,
    type WorldObject
} from './fjord-world.ts';
import { VersionStorage } from './storage/version-storage.ts';
import { type WorkspaceSlot } from './storage/workspace-slot.ts';
import { WorkspaceStorage } from './storage/workspace-storage.ts';
import { validateWorld } from './world-file.ts';

export interface WorldSlot {
    readonly world: FjordWorld;
    readonly savedAt: number;
}
function isSlot(slot: WorldSlot) {
    return Boolean(
        slot && Object.keys(slot).length === 2 && Number.isSafeInteger(slot.savedAt) &&
            !validateWorld(slot.world).length
    );
}

export namespace WorldLibrary {
    export interface Release {
        readonly target: FjordWorld;
        readonly item: WorldObject;
        readonly draft: Omit<LibraryVersion, 'id'>;
        readonly intent: 'create' | 'update';
    }
    export interface Released {
        readonly world: FjordWorld;
        readonly notice: string;
    }
    export type VersionStore = Pick<RallarDataStore<LibraryVersion>, 'getEntries' | 'set' | 'close'>;
    export type ReleaseStore = VersionStore & Pick<RallarDataStore<LibraryVersion>, 'delete'>;
    export type OpenVersions = () => Promise<VersionStore>;
    export interface PlacementPin {
        readonly current: () => boolean;
        readonly sourceVersion: string | undefined;
    }
    export type VersionIntent = 'revision' | 'keep' | PlacementPin;
    export type VersionWrite =
        | ({ readonly intent: 'release'; readonly store: ReleaseStore; } & PlacementPin)
        | { readonly intent: 'revision'; readonly store: VersionStore; }
        | { readonly intent: 'keep'; readonly store: VersionStore; }
        | ({ readonly intent: 'pin'; readonly store: VersionStore; } & PlacementPin);
    export interface Dependencies {
        readonly exclusive: <T>(operation: () => Promise<T>) => Promise<T>;
        readonly openWorkspaces?: () => Promise<Pick<RallarDataStore<WorkspaceSlot>, 'get' | 'set' | 'close'>>;
        readonly open: (
            hydrate: 'eager' | 'lazy'
        ) => Promise<Pick<RallarDataStore<WorldSlot>, 'get' | 'set' | 'getAll' | 'close'>>;
        readonly nextId: () => string;
        readonly now: () => number;
    }
    export type Status = 'Saving' | 'Saved' | 'Retry' | 'Conflict';
}
export class WorldLibrary {
    private readonly runs = new KeyedSerialRuns<string>();
    private readonly dependencies: WorldLibrary.Dependencies;
    private readonly savedAt = new Map<string, number>();
    private readonly versions: VersionStorage;
    private readonly workspaces: WorkspaceStorage;
    readonly readWorkspace;
    readonly saveWorkspace;
    readonly readVersions;
    readonly writeVersion;
    readonly restoreVersions;
    private revision = 0;
    private disposed = false;
    private lastTime = 0;
    constructor(dependencies: WorldLibrary.Dependencies) {
        this.dependencies = dependencies;
        this.versions = new VersionStorage(dependencies);
        this.workspaces = new WorkspaceStorage(dependencies, this.runs, this.savedAt);
        this.readWorkspace = this.workspaces.readWorkspace.bind(this.workspaces);
        this.saveWorkspace = this.workspaces.saveWorkspace.bind(this.workspaces);
        this.readVersions = this.versions.readVersions.bind(this.versions);
        this.writeVersion = this.versions.writeVersion.bind(this.versions);
        this.restoreVersions = this.versions.restoreVersions.bind(this.versions);
    }
    async readSlots() {
        const recovery: string[] = [];
        const slots: WorldSlot[] = [];
        const store = await this.dependencies.open('eager');
        try {
            if (this.disposed) {
                return { worlds: [], recovery };
            }
            for (const slot of await store.getAll()) {
                if (isSlot(slot)) {
                    slots.push(slot);
                }
                else {
                    recovery.push(JSON.stringify(slot?.world ?? slot));
                }
            }
            slots.sort((a, b) => b.savedAt - a.savedAt);
            this.lastTime = slots[0]?.savedAt ?? 0;
            for (const slot of slots) {
                this.savedAt.set(slot.world.id, slot.savedAt);
            }
            return { worlds: slots.map((slot) => slot.world), recovery };
        }
        finally {
            await store.close();
        }
    }
    async openWorld(destination: FjordWorld | string) {
        if (typeof destination !== 'string') {
            const status = await this.save(destination, () => {}, 'create');
            return status === 'Saved' ? destination : undefined;
        }
        try {
            return await this.readWorld(destination);
        }
        catch {
            return undefined;
        }
    }
    private async readWorld(id: string) {
        const store = await this.dependencies.open('lazy');
        try {
            const slot = await store.get(id);
            if (!slot || !isSlot(slot) || slot.world.id !== id) {
                return undefined;
            }
            this.lastTime = Math.max(this.lastTime, slot.savedAt);
            this.savedAt.set(id, slot.savedAt);
            return slot.world;
        }
        finally {
            await store.close();
        }
    }
    create() {
        return createWorld(this.dependencies.nextId());
    }
    save(world: FjordWorld, notify: (status: WorldLibrary.Status) => void, intent: 'create' | 'update' = 'update') {
        const revision = ++this.revision;
        notify('Saving');
        return this.runs.run('slots', async () => {
            let status: WorldLibrary.Status = 'Saved';
            try {
                status = await this.dependencies.exclusive(() => this.writeWorld(world, intent));
            }
            catch {
                status = 'Retry';
            }
            if (!this.disposed && revision === this.revision) {
                notify(status);
            }
            return status;
        });
    }
    private async writeWorld(
        world: FjordWorld,
        intent: 'create' | 'update',
        current?: () => boolean
    ): Promise<WorldLibrary.Status> {
        if (validateWorld(world).length) {
            return 'Retry';
        }
        // A write-through store reads its cache first. Reopen inside the cross-tab lock so the revision comes from disk.
        const store = await this.dependencies.open('lazy');
        try {
            const previous = await store.get(world.id);
            if (previous !== undefined && (!isSlot(previous) || previous.world.id !== world.id)) {
                return 'Retry';
            }
            if ((intent === 'create' && previous) || previous?.savedAt !== this.savedAt.get(world.id)) {
                return 'Conflict';
            }
            // Advancing savedAt also invalidates the workspace bound to the previous world revision.
            if (await this.workspaces.workspaceChanged(world.id) || (current && !current())) {
                return 'Conflict';
            }
            this.lastTime = Math.max(this.lastTime + 1, this.dependencies.now());
            await store.set(world.id, { world, savedAt: this.lastTime });
            this.savedAt.set(world.id, this.lastTime);
            return 'Saved';
        }
        finally {
            // A write-through set has already committed. A close failure cannot undo that placement.
            await store.close().catch(() => false);
        }
    }
    readWorkingDrafts(worlds: readonly FjordWorld[], versions: readonly LibraryVersion[]) {
        return this.runs.run('slots', async () => {
            try {
                return await this.dependencies.exclusive(() => readWorkingDrafts(this.dependencies, worlds, versions));
            }
            catch {
                return { drafts: [], incomplete: true };
            }
        });
    }
    saveRelease(open: () => Promise<WorldLibrary.ReleaseStore>, release: WorldLibrary.Release, current: () => boolean) {
        return this.runs.run('slots', async (): Promise<Either<string, WorldLibrary.Released>> => {
            try {
                return await this.dependencies.exclusive(() => this.writeRelease(open, release, current));
            }
            catch {
                return Either.ofLeft('Could not save the copy. Check available storage.');
            }
        });
    }
    private async writeRelease(
        open: () => Promise<WorldLibrary.ReleaseStore>,
        release: WorldLibrary.Release,
        current: () => boolean
    ) {
        const store = await open();
        try {
            return await this.writePlacement(store, release, current);
        }
        finally {
            await store.close().catch(() => false);
        }
    }
    private async writePlacement(
        store: WorldLibrary.ReleaseStore,
        { draft, target, item, intent }: WorldLibrary.Release,
        current: () => boolean
    ): Promise<Either<string, WorldLibrary.Released>> {
        const version = { ...draft, id: this.dependencies.nextId() };
        const saved = await this.versions.appendVersion(version, {
            store,
            current,
            intent: 'release',
            sourceVersion: item.libraryVersion
        });
        if (!saved.right) {
            return Either.ofLeft(saved.left!);
        }
        const copy = { ...item, libraryVersion: saved.right.id };
        const world = { ...target, objects: [...target.objects, copy] };
        let status: WorldLibrary.Status;
        try {
            status = await this.writeWorld(world, intent, current);
        }
        catch {
            // A lost acknowledgement can follow a successful write. Check disk before removing the pin.
            const recovered = await this.readRelease(world);
            if (recovered) {
                return Either.ofRight({ world, notice: 'Recovered the saved placement. Check it in Build.' });
            }
            status = 'Retry';
        }
        if (status === 'Saved') {
            return Either.ofRight({ world, notice: '' });
        }
        // Both databases share the writer lock. Only this attempt's new version can be removed.
        if (saved.right.id === version.id) {
            try {
                await store.delete(version.id);
            }
            catch {
                return Either.ofLeft('Release interrupted. Check My creations before retrying.');
            }
        }
        return Either.ofLeft(
            status === 'Conflict'
                ? 'This world changed. Reopen it before releasing a copy.'
                : 'Could not save the copy. Check available storage.'
        );
    }
    private async readRelease(world: FjordWorld) {
        const store = await this.dependencies.open('lazy');
        try {
            const slot = await store.get(world.id);
            if (!slot || !jsonEquals(slot.world, world)) {
                return false;
            }
            this.savedAt.set(world.id, slot.savedAt);
            return true;
        }
        finally {
            await store.close();
        }
    }
    async dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.versions.dispose();
        await this.runs.whenIdle('slots');
    }
}
