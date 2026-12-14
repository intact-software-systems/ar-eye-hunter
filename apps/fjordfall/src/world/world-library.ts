import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import { previewBackup, type BackupPreview } from '../library/library-backup.ts';
import {
    isVersion,
    validAncestry,
    type LibraryVersion
} from '../library/library-version.ts';
import { findDraftVersion, readWorkingDrafts } from '../library/working-drafts.ts';
import {
    createWorld,
    type FjordWorld,
    type WorldObject
} from './fjord-world.ts';
import {
    fitDrawingHistory,
    validWorkspace,
    type WorkspaceSlot,
    type WorkspaceState
} from './workspace-slot.ts';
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
    private readonly workspaces = new Map<string, { slot: WorkspaceSlot | undefined; writable: boolean; }>();
    private revision = 0;
    private disposed = false;
    private lastTime = 0;
    constructor(dependencies: WorldLibrary.Dependencies) {
        this.dependencies = dependencies;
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
    async readWorkspace(world: FjordWorld): Promise<{ state?: WorkspaceState; draftNotice: string; }> {
        const open = this.dependencies.openWorkspaces;
        if (!open) {
            return { draftNotice: '' };
        }
        return this.runs.run('slots', async () => {
            this.workspaces.delete(world.id);
            try {
                const store = await open();
                try {
                    const slot = await store.get(world.id);
                    const savedAt = this.savedAt.get(world.id);
                    const valid = slot === undefined || validWorkspace(slot, world);
                    if (valid && (!slot || slot.savedAt === savedAt)) {
                        this.workspaces.set(world.id, { slot, writable: true });
                        return { state: slot, draftNotice: '' };
                    }
                    if (
                        valid && slot?.draft && savedAt !== undefined && slot.savedAt < savedAt &&
                        jsonEquals(slot.draftSource, world.sketch)
                    ) {
                        this.workspaces.set(world.id, { slot, writable: true });
                        const { drawingHistory, ...recovered } = slot;
                        return {
                            state: {
                                ...recovered,
                                mode: 'Create' as const,
                                selected: '',
                                buildInk: 3,
                                buildTool: 'Orbit' as const,
                                pending: null,
                                placement: 'new' as const
                            },
                            draftNotice: 'Recovered your last saved draft. Check your edits and place it again.'
                        };
                    }
                    // Keep the observed value for cross-tab comparisons, but never replace an unreadable workspace.
                    this.workspaces.set(world.id, { slot, writable: false });
                    return { draftNotice: 'Invalid or outdated workspace. The saved draft was left untouched.' };
                }
                finally {
                    await store.close();
                }
            }
            catch {
                return { draftNotice: 'Could not read the saved workspace.' };
            }
        });
    }
    saveWorkspace(world: FjordWorld, state: WorkspaceState) {
        if (!this.workspaces.get(world.id)?.writable) {
            return;
        }
        return this.runs.run('slots', async () => {
            try {
                return await this.dependencies.exclusive(() => this.writeWorkspace(world, state));
            }
            catch {
                return 'Could not save your workspace. Check available storage.';
            }
        });
    }
    private async writeWorkspace(world: FjordWorld, state: WorkspaceState) {
        const open = this.dependencies.openWorkspaces;
        if (!open) {
            return '';
        }
        const savedAt = this.savedAt.get(world.id);
        const previous = this.workspaces.get(world.id)?.slot;
        const conflict = 'The workspace changed in another tab. Reload before editing.';
        const worlds = await this.dependencies.open('lazy');
        try {
            const current = await worlds.get(world.id);
            if (savedAt === undefined || current?.savedAt !== savedAt || !jsonEquals(world, current.world)) {
                return conflict;
            }
        }
        finally {
            await worlds.close();
        }
        const store = await open();
        try {
            if (!jsonEquals(previous, await store.get(world.id))) {
                return conflict;
            }
            let slot = fitDrawingHistory({
                ...state,
                version: 1,
                worldId: world.id,
                savedAt,
                revision: (previous?.revision ?? 0) + 1
            });
            if (!validWorkspace(slot, world)) {
                return 'Could not save this workspace. Check the draft and its size.';
            }
            try {
                await store.set(world.id, slot);
            }
            catch (error) {
                if (!slot.drawingHistory || !(error instanceof Error) || error.name !== 'QuotaExceededError') {
                    throw error;
                }
                const { drawingHistory, ...draft } = slot;
                slot = draft;
                await store.set(world.id, slot);
            }
            this.workspaces.set(world.id, { slot, writable: true });
            return '';
        }
        finally {
            await store.close();
        }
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
    private async workspaceChanged(id: string) {
        if (!this.dependencies.openWorkspaces) {
            return false;
        }
        const store = await this.dependencies.openWorkspaces();
        try {
            return !jsonEquals(this.workspaces.get(id)?.slot, await store.get(id));
        }
        finally {
            await store.close();
        }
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
            if (await this.workspaceChanged(world.id) || (current && !current())) {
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
    async readVersions(open: WorldLibrary.OpenVersions): Promise<Either<string, LibraryVersion[]>> {
        try {
            const store = await open();
            try {
                const entries = await store.getEntries();
                if (
                    entries.some(([id, entry]) => !isVersion(entry) || entry.id !== id) ||
                    !validAncestry(new Map(entries))
                ) {
                    return Either.ofLeft('Invalid library. No copies changed.');
                }
                return Either.ofRight(entries.map(([, entry]) => entry));
            }
            finally {
                await store.close();
            }
        }
        catch {
            return Either.ofLeft('Could not read the local library.');
        }
    }
    async writeVersion(
        open: WorldLibrary.OpenVersions,
        draft: Omit<LibraryVersion, 'id'>,
        intent: WorldLibrary.VersionIntent = 'revision'
    ): Promise<Either<string, LibraryVersion>> {
        const version = { ...draft, id: this.dependencies.nextId() };
        try {
            return await this.dependencies.exclusive(async () => {
                const store = await open();
                try {
                    return await this.appendVersion(
                        version,
                        typeof intent === 'string' ? { store, intent } : { store, ...intent, intent: 'pin' }
                    );
                }
                finally {
                    await store.close();
                }
            });
        }
        catch {
            return Either.ofLeft('Could not save this version. Check available storage.');
        }
    }
    private async appendVersion(
        version: LibraryVersion,
        write: WorldLibrary.VersionWrite
    ): Promise<Either<string, LibraryVersion>> {
        const { store, intent } = write;
        if (!isVersion(version)) {
            return Either.ofLeft('Invalid library item. Check the name, links and size.');
        }
        const entries = await store.getEntries();
        const versions = new Map(entries);
        if (
            this.disposed || versions.has(version.id) ||
            entries.some(([id, entry]) => id !== entry.id || !isVersion(entry))
        ) {
            return Either.ofLeft('Invalid library. No copies changed.');
        }
        versions.set(version.id, version);
        if (!validAncestry(versions)) {
            return Either.ofLeft('Could not add a version.');
        }
        if ('current' in write && !write.current()) {
            return Either.ofLeft('Placement changed before saving.');
        }
        if (intent !== 'revision') {
            const sourceVersion = intent === 'keep' ? undefined : write.sourceVersion;
            const match = findDraftVersion(entries.map(([, entry]) => entry), version.world, sourceVersion);
            if (match) {
                return Either.ofRight(match);
            }
        }
        try {
            await store.set(version.id, version);
        }
        catch {
            // The ID was absent under this same writer lock. A rejected set may have lost its acknowledgement.
            if (intent === 'release') {
                await store.delete(version.id);
            }
            return Either.ofLeft('Could not save this version. Check available storage.');
        }
        return Either.ofRight(version);
    }
    saveRelease(open: () => Promise<WorldLibrary.ReleaseStore>, release: WorldLibrary.Release, current: () => boolean) {
        return this.runs.run('slots', async (): Promise<Either<string, WorldLibrary.Released>> => {
            try {
                return await this.dependencies.exclusive(() => this.writeRelease(open, release, current));
            }
            catch {
                return Either.ofLeft('Could not save this creation. Check available storage.');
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
        const saved = await this.appendVersion(version, {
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
                : 'Could not save this creation. Check available storage.'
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
    async restoreVersions(
        open: WorldLibrary.OpenVersions,
        preview: BackupPreview,
        choice: 'both' | 'local'
    ): Promise<Either<string, LibraryVersion[]>> {
        let written = 0;
        const count = preview.add.length + (choice === 'both' ? preview.copies.length : 0);
        try {
            return await this.dependencies.exclusive(async () => {
                const store = await open();
                try {
                    const entries = await store.getEntries();
                    if (entries.some(([id, v]) => !isVersion(v) || id !== v.id) || !validAncestry(new Map(entries))) {
                        return Either.ofLeft('Invalid library. No copies changed.');
                    }
                    const local = entries.map(([, v]) => v);
                    const checked = (await previewBackup(preview.versions, local)).right;
                    if (!checked || !jsonEquals(preview, checked)) {
                        return Either.ofLeft('Library changed. Reopen the backup to review it again.');
                    }
                    const writes = choice === 'both' ? [...checked.add, ...checked.copies] : checked.add;
                    for (const version of writes) {
                        if (this.disposed) {
                            throw Error('Library closed');
                        }
                        await store.set(version.id, version);
                        written++;
                    }
                    return Either.ofRight([...local, ...writes]);
                }
                finally {
                    await store.close();
                }
            });
        }
        catch {
            return Either.ofLeft(
                `Restored ${written} of ${count} versions. Check storage and reopen the backup to resume.`
            );
        }
    }
    async dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        await this.runs.whenIdle('slots');
    }
}
