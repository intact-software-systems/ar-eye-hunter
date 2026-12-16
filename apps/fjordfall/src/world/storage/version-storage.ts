import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { type BackupPreview } from '../../library/backup/library-backup.ts';
import { previewBackup } from '../../library/backup/preview-backup.ts';
import { isVersion, type LibraryVersion } from '../../library/library-version.ts';
import { validAncestry } from '../../library/version-history.ts';
import { findDraftVersion } from '../../library/working-drafts.ts';
import type { WorldLibrary } from '../world-library.ts';

export class VersionStorage {
    private readonly dependencies: WorldLibrary.Dependencies;
    private disposed = false;
    constructor(dependencies: WorldLibrary.Dependencies) {
        this.dependencies = dependencies;
    }
    dispose() {
        this.disposed = true;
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
    async appendVersion(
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
}
