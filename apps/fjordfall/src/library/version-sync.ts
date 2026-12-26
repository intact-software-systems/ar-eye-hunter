import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import { hasSoloDesign, soloDesignNotice } from '../world/solo-design.ts';
import { compressFile, decompressFile } from '../world/storage/compressed-file.ts';
import { isVersion, readVersionFile, type LibraryVersion } from './library-version.ts';
import { validAncestry } from './version-history.ts';

export const compressedLimit = 10000;
export const tooLarge = 'Too large for cloud storage. Export a library file instead.';
const uploadBytes = 32 * 1024 * 1024;
const invalid = 'Cannot read the account library. No local versions changed.';
const uploadCount = 128;
// Two devices can both pass admission before seeing the other's append.
const recoveryCount = uploadCount * 2;
const recoveryBytes = uploadBytes * 2;
const full = 'Account full. Keep this version on your device.';

interface RemoteLibrary {
    readonly versions: Map<string, LibraryVersion>;
    readonly bytes: number;
}

interface VersionSync {
    readonly writes: ReadonlyMap<string, string>;
    readonly versions: LibraryVersion[];
}

export async function computeVersionSync(
    remote: Record<string, string>,
    local: readonly LibraryVersion[]
): Promise<Either<string, VersionSync>> {
    const stored = await readVersions(remote);
    if (!stored) {
        return Either.ofLeft(invalid);
    }
    const merged = stored.versions;
    if ([...merged.values()].some((entry) => hasSoloDesign(entry.world))) {
        return Either.ofLeft(soloDesignNotice);
    }
    const pending: LibraryVersion[] = [];
    for (const entry of local) {
        if (!isVersion(entry)) {
            return Either.ofLeft(invalid);
        }
        if (hasSoloDesign(entry.world)) {
            return Either.ofLeft(soloDesignNotice);
        }
        const previous = merged.get(entry.id);
        if (previous && !jsonEquals(previous, entry)) {
            return Either.ofLeft('Version conflict. Save a separate copy.');
        }
        if (!previous) {
            pending.push(entry);
            merged.set(entry.id, entry);
        }
    }
    if (pending.length && merged.size > uploadCount) {
        return Either.ofLeft(full);
    }
    if (!validAncestry(merged)) {
        return Either.ofLeft(invalid);
    }

    const writes = new Map<string, string>();
    let bytes = stored.bytes;
    for (const entry of pending) {
        const json = JSON.stringify(entry);
        bytes += new TextEncoder().encode(json).length;
        if (bytes > uploadBytes) {
            return Either.ofLeft(full);
        }
        const compressed = await compressFile(json);
        if (compressed.length > compressedLimit) {
            return Either.ofLeft(tooLarge);
        }
        writes.set(entry.id, compressed);
    }

    return Either.ofRight({ writes, versions: [...merged.values()] });
}

async function readVersions(remote: Record<string, string>): Promise<RemoteLibrary | undefined> {
    if (!remote || typeof remote !== 'object' || Array.isArray(remote) || Object.keys(remote).length > recoveryCount) {
        return;
    }
    const versions = new Map<string, LibraryVersion>();
    let total = 0;
    for (const [id, compressed] of Object.entries(remote)) {
        if (typeof compressed !== 'string') {
            return;
        }
        const file = await decompressFile(compressed, compressedLimit);
        if (!file.right) {
            return;
        }
        total += file.right.size;
        if (total > recoveryBytes) {
            return;
        }
        const entry = (await readVersionFile(file.right)).right;
        if (!entry || entry.id !== id) {
            return;
        }
        versions.set(id, entry);
    }
    return validAncestry(versions) ? { versions, bytes: total } : undefined;
}
