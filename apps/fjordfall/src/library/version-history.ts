import 'ajv';

import type { LibraryVersion } from './library-version.ts';

export function versionHistory(head: LibraryVersion, versions: LibraryVersion[]) {
    const byId = new Map(versions.map((entry) => [entry.id, entry]));
    const entries: LibraryVersion[] = [];
    for (let current: LibraryVersion | undefined = head; current; current = byId.get(current.parent)) {
        entries.push(current);
        byId.delete(current.id);
    }
    return entries;
}

export function validAncestry(versions: ReadonlyMap<string, LibraryVersion>) {
    const checked = new Set<string>();
    for (const version of versions.values()) {
        const path = new Set<string>();
        let node: LibraryVersion | undefined = version;
        while (node && !checked.has(node.id)) {
            if (path.has(node.id)) {
                return false;
            }
            path.add(node.id);
            node = versions.get(node.parent);
            if (node && (node.kind !== version.kind || node.folder !== version.folder)) {
                return false;
            }
        }
        for (const id of path) {
            checked.add(id);
        }
    }
    return true;
}
