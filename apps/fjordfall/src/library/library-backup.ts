import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toBase64Url } from '@shared/encoding/base64url.ts';
import { jsonEquals, stableJsonStringify } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { isVersion, validAncestry, type LibraryVersion } from './library-version.ts';

const format = 'fjordfall-library-1';
const limit = 64 * 1024 * 1024;
const tooLarge = 'Backups must fit in 64 MiB.';
const invalid = 'Invalid library backup. Check the version history and links (1–256 versions).';

export interface BackupPreview {
    readonly versions: readonly LibraryVersion[];
    readonly add: readonly LibraryVersion[];
    readonly copies: readonly LibraryVersion[];
    readonly unchanged: number;
    readonly labels: readonly string[];
}

function dependencyOrder(versions: readonly LibraryVersion[]) {
    if (!versions.length || versions.length > 256 || !versions.every(isVersion)) {
        return;
    }
    const entries = new Map(versions.map((v) => [v.id, v]));
    if (entries.size !== versions.length || !validAncestry(entries)) {
        return;
    }
    const ordered = new Map<string, LibraryVersion>();
    function visit(id: string): boolean {
        if (ordered.has(id)) {
            return true;
        }
        const version = entries.get(id);
        if (!version) {
            return false;
        }
        entries.delete(id);
        if (version.parent && !visit(version.parent)) {
            return false;
        }
        for (const object of version.world.objects) {
            if (object.libraryVersion && !visit(object.libraryVersion)) {
                return false;
            }
        }
        ordered.set(id, version);
        return true;
    }
    if (versions.every((v) => visit(v.id))) {
        return [...ordered.values()];
    }
}

function relink(version: LibraryVersion, ids: ReadonlyMap<string, string>) {
    const parent = ids.get(version.parent) ?? '';
    const objects = version.world.objects.map((item) => {
        if (!item.libraryVersion) {
            return item;
        }
        const { libraryVersion, ...rest } = item;
        const replacement = ids.get(libraryVersion);
        return replacement ? { ...rest, libraryVersion: replacement } : rest;
    });
    return { ...version, parent, world: { ...version.world, objects } };
}

export function libraryBackup(versions: readonly LibraryVersion[]): Either<string, string> {
    if (versions.length > 256) {
        return Either.ofLeft(invalid);
    }
    const ids = new Map(versions.map((v) => [v.id, v.id]));
    const ordered = dependencyOrder(versions.map((v) => relink(v, ids)));
    if (!ordered) {
        return Either.ofLeft(invalid);
    }
    const data = JSON.stringify({ format, versions: ordered });
    return new TextEncoder().encode(data).length > limit ? Either.ofLeft(tooLarge) : Either.ofRight(data);
}

export async function readBackup(file: File): Promise<Either<string, LibraryVersion[]>> {
    if (file.size > limit) {
        return Either.ofLeft(tooLarge);
    }
    try {
        const value: ApiJsonValue = JSON.parse(await file.text());
        if (
            isApiJsonObject(value) && Object.keys(value).length === 2 && value.format === format &&
            Array.isArray(value.versions) && value.versions.length <= 256 && value.versions.every(isVersion)
        ) {
            const ordered = dependencyOrder(value.versions);
            if (ordered) {
                return Either.ofRight(ordered);
            }
        }
    }
    catch {
        return Either.ofLeft('Cannot read this library backup.');
    }
    return Either.ofLeft(invalid);
}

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
