import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import { compressFile, decompressFile } from '../world/compressed-file.ts';
import { isVersion, readVersionFile, validAncestry, type LibraryVersion } from './library-version.ts';

export const compressedLimit = 10000;
export const tooLarge = 'Too large for cloud storage. Export a library file instead.';
const sizeLimit = 32 * 1024 * 1024;
const invalid = 'Cannot read the account library. No local versions changed.';
const limit = 128;

interface VersionSync {
    readonly writes: ReadonlyMap<string, string>;
    readonly versions: LibraryVersion[];
}

export async function computeVersionSync(
    remote: Record<string, string>,
    local: readonly LibraryVersion[]
): Promise<Either<string, VersionSync>> {
    const merged = await readVersions(remote);
    if (!merged) {
        return Either.ofLeft(invalid);
    }
    const pending: LibraryVersion[] = [];
    for (const entry of local) {
        if (!isVersion(entry)) {
            return Either.ofLeft(invalid);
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
    if (merged.size > limit) {
        return Either.ofLeft('Account full. Keep this version on your device.');
    }
    if (!validAncestry(merged)) {
        return Either.ofLeft(invalid);
    }

    const writes = new Map<string, string>();
    let bytes = 0;
    for (const entry of merged.values()) {
        bytes += new TextEncoder().encode(JSON.stringify(entry)).length;
    }
    if (bytes > sizeLimit) {
        return Either.ofLeft(tooLarge);
    }
    for (const entry of pending) {
        const compressed = await compressFile(JSON.stringify(entry));
        if (compressed.length > compressedLimit) {
            return Either.ofLeft(tooLarge);
        }
        writes.set(entry.id, compressed);
    }

    return Either.ofRight({ writes, versions: [...merged.values()] });
}

async function readVersions(remote: Record<string, string>) {
    if (!remote || typeof remote !== 'object' || Array.isArray(remote) || Object.keys(remote).length > limit) {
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
        if (total > sizeLimit) {
            return;
        }
        const entry = (await readVersionFile(file.right)).right;
        if (!entry || entry.id !== id) {
            return;
        }
        versions.set(id, entry);
    }
    return validAncestry(versions) ? versions : undefined;
}
