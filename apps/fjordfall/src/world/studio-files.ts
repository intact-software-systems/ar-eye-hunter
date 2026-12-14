import { rallar } from '@shared-web/browser/rallar.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { BackupPreview } from '../library/library-backup.ts';
import {
    isVersion,
    readVersionFile,
    type LibraryVersion
} from '../library/library-version.ts';
import type { FjordWorld, WorldObject } from './fjord-world.ts';
import type { StudioView } from './studio-view.ts';
import type { Studio } from './studio.ts';
import type { WorkspaceState } from './workspace-slot.ts';
import { readWorldFile } from './world-file.ts';
import type { WorldLibrary } from './world-library.ts';

export class StudioFiles {
    private readonly dependencies: Studio.Dependencies;
    private readonly snapshot: () => StudioView;
    private readonly publish: (change: Partial<StudioView>, state?: WorkspaceState) => void;
    recovery: readonly string[] = [];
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
        this.publish({
            status,
            worlds,
            notice: status === 'Conflict'
                ? 'Changed in another tab. Export your edits before reloading.'
                : this.snapshot().notice
        });
    }
    async switchWorld(destination: FjordWorld | string, via: 'menu' | 'portal' = 'menu') {
        if (this.snapshot().busy || this.snapshot().status !== 'Saved') {
            return;
        }
        this.publish({ busy: true });
        const world = await this.dependencies.library.openWorld(destination);
        if (!world) {
            this.publish({ busy: false, notice: 'Cannot open this world. Check available storage.' });
            return;
        }

        const { state, draftNotice } = await this.dependencies.library.readWorkspace(world);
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
    async savePlacement(world: FjordWorld) {
        const current = this.snapshot();
        if (current.busy || current.status !== 'Saved' || current.draftSaving || world.id !== current.world.id) {
            return false;
        }
        this.publish({ busy: true });
        return this.writeCopy(world);
    }
    private async writeCopy(world: FjordWorld) {
        const result = await this.dependencies.library.save(world, () => {});
        if (this.disposed) {
            return false;
        }
        if (result !== 'Saved') {
            this.publish({
                busy: false,
                notice: result === 'Conflict'
                    ? 'This world changed. Reopen it before releasing a copy.'
                    : 'Could not save this creation. Check available storage.'
            });
            return false;
        }
        return true;
    }
    async addCreation(target: FjordWorld, item: WorldObject) {
        const view = this.snapshot();
        if (
            view.busy || view.status !== 'Saved' || view.draftSaving || view.world.id === target.id ||
            !view.worlds.includes(target)
        ) {
            return;
        }
        this.publish({ busy: true });
        const library = this.dependencies.library;
        const { state, draftNotice } = await library.readWorkspace(target);
        if (this.disposed) {
            return;
        }
        if (draftNotice || state?.pending || state?.editing) {
            this.publish({ busy: false, notice: draftNotice || 'Finish the edit in that world first.' });
            return;
        }
        const world = { ...target, objects: [...target.objects, item] };
        if (!await this.writeCopy(world)) {
            return;
        }
        const next = state && { ...state, mode: 'Build' as const, selected: item.id };
        const notice = next ? await library.saveWorkspace(world, next) : '';
        if (!this.disposed) {
            this.publish({
                world,
                worlds: [world, ...view.worlds.filter((entry) => entry.id !== world.id)],
                busy: false,
                draftNotice: notice ?? '',
                notice: ''
            }, next);
        }
    }
    newWorld() {
        return this.switchWorld(this.dependencies.library.create());
    }
    readVersions() {
        return this.dependencies.library.readVersions(openVersions);
    }
    async restoreVersions(preview: BackupPreview, choice: 'both' | 'local') {
        const result = await this.dependencies.library.restoreVersions(openVersions, preview, choice);
        this.versionWrites++;
        return result;
    }
    async writeVersion(draft: Omit<LibraryVersion, 'id'>, current?: () => boolean) {
        const result = await this.dependencies.library.writeVersion(openVersions, draft, current);
        if (result.right) {
            this.versionWrites++;
        }
        return result;
    }
    async saveVersion(draft: Omit<LibraryVersion, 'id'>) {
        const result = await this.writeVersion(draft);
        return result.right ? this.readVersions() : Either.ofLeft<string, LibraryVersion[]>(result.left!);
    }
    async importVersion(file: File) {
        const sequence = ++this.importSequence;
        const result = await readVersionFile(file);
        if (this.disposed || this.importSequence !== sequence || !result.right) {
            return Either.ofLeft<string, LibraryVersion[]>(result.left ?? 'Import cancelled.');
        }
        return this.saveVersion({ ...result.right, parent: '' });
    }
    async import(file: File) {
        const sequence = ++this.importSequence;
        const current = this.snapshot();
        const result = await readWorldFile(file, this.dependencies.nextId());
        if (this.disposed || sequence !== this.importSequence || this.snapshot() !== current) {
            return;
        }
        if (result.right) {
            await this.switchWorld(result.right);
        }
        else {
            this.publish({ notice: result.left ?? 'Invalid world' });
        }
    }
}

function openVersions() {
    return rallar.data.open<LibraryVersion>('library', {
        dbName: 'fjordfall-library',
        scope: 'app',
        hydrate: 'eager',
        sync: false,
        durability: 'write-through',
        isValid: isVersion
    });
}
