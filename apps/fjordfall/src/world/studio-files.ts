import { rallar } from '@shared-web/browser/rallar.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { BackupPreview } from '../library/backup/library-backup.ts';
import {
    isVersion,
    readVersionFile,
    type LibraryVersion
} from '../library/library-version.ts';
import type { WorkingDraft } from '../library/working-drafts.ts';
import type { FjordWorld } from './fjord-world.ts';
import { createPlacementDraft } from './release-creation.ts';
import type { WorkspaceState } from './storage/workspace-slot.ts';
import {
    canSwitchWorld,
    openStudioView,
    workspaceReady,
    type StudioView
} from './studio-view.ts';
import type { Studio } from './studio.ts';
import { Workspaces } from './workspaces.ts';
import { readWorldFile } from './world-file.ts';
import type { WorldLibrary } from './world-library.ts';

export namespace StudioFiles {
    export interface SavedRelease extends WorldLibrary.Released {
        readonly worlds: readonly FjordWorld[];
        readonly draftNotice: string;
        readonly draftSaveFailed: boolean;
    }
}

export class StudioFiles {
    private readonly dependencies: Studio.Dependencies;
    private readonly snapshot: () => StudioView;
    private readonly publish: (change: Partial<StudioView>, state?: WorkspaceState) => void;
    recovery: readonly string[] = [];
    draftSave?: Promise<string>;
    private versionWrites = 0;
    get libraryRevision() {
        return this.versionWrites;
    }
    private importSequence = 0;
    private disposed = false;
    constructor(
        dependencies: Studio.Dependencies,
        snapshot: () => StudioView,
        publish: (change: Partial<StudioView>, state?: WorkspaceState) => void
    ) {
        this.dependencies = dependencies;
        this.snapshot = snapshot;
        this.publish = publish;
    }
    async start() {
        try {
            const { worlds, recovery } = await this.dependencies.library.readSlots();
            if (this.disposed) {
                return;
            }
            this.recovery = recovery;
            const notice = recovery.length ? 'Some saves could not open. Download recovery copies in Worlds.' : '';
            const world = worlds[0] ?? this.snapshot().world;
            const { state, draftNotice } = await this.dependencies.library.readWorkspace(world);
            this.publish({ worlds, world, notice, draftNotice, busy: false }, state);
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
        await this.dependencies.library.dispose();
    }
    save() {
        const { world } = this.snapshot();
        return this.dependencies.library.save(world, (status) => this.reportSave(world, status));
    }
    private reportSave(world: FjordWorld, status: WorldLibrary.Status) {
        const worlds = status === 'Saved'
            ? [world, ...this.snapshot().worlds.filter((item) => item.id !== world.id)]
            : this.snapshot().worlds;
        if (status === 'Conflict') {
            this.publish({ status, worlds, notice: 'Changed in another tab. Export your edits before reloading.' });
            return;
        }
        this.publish({ status, worlds });
    }
    async switchWorld(
        destination: FjordWorld | string,
        via: 'menu' | 'portal' | { readonly adventure: AbortSignal; } = 'menu'
    ) {
        const before = this.snapshot();
        if (before.draftSaving) {
            await this.draftSave;
        }
        const source = this.snapshot();
        const launch = typeof via === 'object' ? via.adventure : undefined;
        if (this.disposed || source.world !== before.world || !canSwitchWorld(source) || launch?.aborted) {
            return;
        }
        // Global busy replaces the whole screen, including the unsaved drawing in the adventure dialog.
        if (!launch) {
            this.publish({ busy: true });
        }
        const world = await this.dependencies.library.openWorld(destination);
        if (!world) {
            if (!launch) {
                this.publish({ busy: false, notice: 'Cannot open this world. Check available storage.' });
            }
            return;
        }

        const { state, draftNotice } = await this.dependencies.library.readWorkspace(world);
        if (this.disposed || launch && (launch.aborted || this.snapshot() !== source)) {
            return;
        }
        if (via === 'portal' && draftNotice) {
            this.publish({
                busy: false,
                notice: 'This world needs attention. Open it from Worlds to check the saved workspace.'
            });
            return;
        }
        this.publish({
            world,
            worlds: [world, ...this.snapshot().worlds.filter((item) => item.id !== world.id)],
            busy: false,
            draftNotice
        }, state);
    }
    async saveRelease(
        release: WorldLibrary.Release,
        current: () => boolean,
        workspace: WorkspaceState
    ): Promise<StudioFiles.SavedRelease | undefined> {
        const { target, item } = release;
        const view = this.snapshot();
        const here = target === view.world;
        const library = this.dependencies.library;
        let next: WorkspaceState;
        if (here) {
            next = { ...workspace, mode: 'Build', selected: item.id, buildTool: 'Orbit' };
        }
        else {
            const { state, draftNotice } = await library.readWorkspace(target);
            if (draftNotice || state?.pending || state?.editing) {
                this.publish({ notice: draftNotice || 'Finish the edit in that world first.' });
                return;
            }
            const destination = state ?? new Workspaces().snapshot(openStudioView(target));
            next = { ...destination, mode: 'Build', selected: item.id };
        }

        const result = await library.saveRelease(openVersions, release, current);
        if (this.disposed) {
            return;
        }
        if (!result.right) {
            this.publish({ notice: result.left! });
            return;
        }
        this.versionWrites++;
        const { world, notice } = result.right;
        const draftNotice = await library.saveWorkspace(world, next);
        const worlds = [world, ...view.worlds.filter((entry) => entry.id !== world.id)];
        const saved = { world, worlds, notice, draftNotice: draftNotice ?? '', draftSaveFailed: !!draftNotice };
        if (here) {
            return saved;
        }
        // This release owns the archive write. Only the source workspace needs to be settled here.
        if (!current() || !workspaceReady(this.snapshot())) {
            this.publish({ worlds, notice: 'Copy saved. Your current edit is still open.', noticeKind: 'success' });
            return;
        }
        this.publish({ ...saved, selected: item.id }, next);
        return saved;
    }
    newWorld() {
        return this.switchWorld(this.dependencies.library.create());
    }
    readWorkingDrafts(versions: readonly LibraryVersion[]) {
        return this.dependencies.library.readWorkingDrafts(this.snapshot().worlds, versions);
    }
    readVersions() {
        return this.dependencies.library.readVersions(openVersions);
    }
    async restoreVersions(preview: BackupPreview, choice: 'both' | 'local') {
        const result = await this.dependencies.library.restoreVersions(openVersions, preview, choice);
        this.versionWrites++;
        return result;
    }
    async writeVersion(draft: Omit<LibraryVersion, 'id'>, intent: WorldLibrary.VersionIntent = 'revision') {
        const result = await this.dependencies.library.writeVersion(openVersions, draft, intent);
        if (result.right) {
            this.versionWrites++;
        }
        return result;
    }
    async saveVersion(draft: Omit<LibraryVersion, 'id'> | WorkingDraft) {
        const result = draft.kind === 'Autosave'
            ? await this.writeVersion(
                createPlacementDraft(draft.world.objects[0], draft.world.sketch, this.dependencies.nextId()),
                'keep'
            )
            : await this.writeVersion(draft);
        return result.right ? this.readVersions() : Either.ofLeft<string, LibraryVersion[]>(result.left!);
    }
    async importVersion(file: File, session?: AbortSignal) {
        const sequence = ++this.importSequence;
        if (session?.aborted) {
            return Either.ofLeft<string, LibraryVersion[]>('Import cancelled.');
        }
        const read = readVersionFile(file);
        const cancelled = session && new Promise<void>((resolve) => {
            session.addEventListener('abort', () => resolve(), { once: true });
        });
        const result = cancelled ? await Promise.race([read, cancelled]) : await read;
        if (session?.aborted || this.disposed || this.importSequence !== sequence || !result?.right) {
            return Either.ofLeft<string, LibraryVersion[]>(result?.left ?? 'Import cancelled.');
        }
        return this.saveVersion({ ...result.right, parent: '' });
    }
    async import(
        file: File,
        reportFailure: (notice: string) => void = (notice) => this.publish({ notice }),
        session?: AbortSignal
    ) {
        const sequence = ++this.importSequence;
        const current = this.snapshot();
        const result = await readWorldFile(file, this.dependencies.nextId());
        if (session?.aborted || this.disposed || sequence !== this.importSequence || this.snapshot() !== current) {
            return;
        }
        if (result.right) {
            await this.switchWorld(result.right);
        }
        else {
            reportFailure(result.left ?? 'Invalid world');
        }
    }
}

function openVersions() {
    return rallar.data.open<LibraryVersion>('library', {
        dbName: 'fjordfall-library',
        scope: 'app',
        // getEntries reads disk. Open first so a failed read still reaches the caller's finally and closes the store.
        hydrate: 'lazy',
        sync: false,
        durability: 'write-through',
        isValid: isVersion
    });
}
