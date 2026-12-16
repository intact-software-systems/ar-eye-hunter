import { toBase64Url } from '@shared/encoding/base64url.ts';
import { jsonEquals, stableJsonStringify } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import { isVersion, type LibraryVersion } from '../library-version.ts';
import { validAncestry } from '../version-history.ts';
import { dependencyOrder, invalid, relink } from './library-backup.ts';
import type { BackupPreview } from './library-backup.ts';

async function copyId(version: LibraryVersion) {
    const bytes = new TextEncoder().encode(stableJsonStringify(version));
    return 'copy_' + toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function previewBackup(
    versions: readonly LibraryVersion[],
    local: readonly LibraryVersion[]
): Promise<Either<string, BackupPreview>> {
    const ordered = dependencyOrder(versions);
    if (!ordered) {
        return Either.ofLeft(invalid);
    }
    const existing = new Map(local.map((v) => [v.id, v]));
    const reserved = new Set<string>();
    for (const entry of local) {
        if (entry.parent && !existing.has(entry.parent)) {
            reserved.add(entry.parent);
        }
        for (const item of entry.world.objects) {
            if (item.libraryVersion && !existing.has(item.libraryVersion)) {
                reserved.add(item.libraryVersion);
            }
        }
    }
    const labels: string[] = [];
    const incoming = new Set(versions.map((v) => v.id));
    const ids = new Map<string, string>();
    const add: LibraryVersion[] = [];
    const copies: LibraryVersion[] = [];
    for (const source of ordered) {
        const linked = relink(source, ids);
        const current = existing.get(source.id);
        const fork = reserved.has(source.id) || !jsonEquals(linked, source) ||
            !!current && !jsonEquals(current, source);
        if (fork && !crypto.subtle) {
            return Either.ofLeft('Use a secure browser connection to restore conflicting copies.');
        }
        const id = fork ? await copyId(linked) : source.id;
        const target = { ...linked, id };
        const saved = existing.get(id);
        if (
            reserved.has(id) || (fork && incoming.has(id)) || (saved && !jsonEquals(saved, target)) ||
            !isVersion(target)
        ) {
            return Either.ofLeft(invalid);
        }
        ids.set(source.id, id);
        labels.push(saved ? 'Already here' : fork ? 'Separate copy' : 'New');
        if (!saved) {
            (fork ? copies : add).push(target);
            existing.set(id, target);
        }
    }
    if (!validAncestry(existing)) {
        return Either.ofLeft(invalid);
    }
    return Either.ofRight({
        versions: ordered,
        labels,
        add,
        copies,
        unchanged: versions.length - add.length - copies.length
    });
}
