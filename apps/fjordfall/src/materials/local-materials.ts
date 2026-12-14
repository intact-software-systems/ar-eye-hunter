import { rallar } from '@shared-web/browser/rallar.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

export interface SavedMaterial<T> {
    readonly id: string;
    readonly file: T;
}
export type MaterialChange<T> = { readonly add: T; } | { readonly remove: string; };
export async function localMaterials<T extends { readonly name: string; }>(
    collection: 'patterns' | 'finishes',
    isValid: (value: unknown) => value is T,
    change?: MaterialChange<T>
): Promise<SavedMaterial<T>[]> {
    const store = await rallar.data.open<T>(collection, {
        dbName: 'fjordfall-' + collection,
        scope: 'app',
        hydrate: 'eager',
        durability: 'write-through',
        sync: false,
        isValid
    });
    try {
        if (change && 'add' in change) {
            await store.set(crypto.randomUUID(), change.add);
        }
        if (change && 'remove' in change) {
            await store.delete(change.remove);
        }
        const entries = await store.getEntries();
        return entries.map(([id, file]) => ({ id, file })).sort((a, b) => a.file.name.localeCompare(b.file.name));
    }
    finally {
        await store.close();
    }
}

export async function readMaterialFile<T>(
    file: Pick<File, 'size' | 'text'>,
    kind: string,
    validate: (value: unknown) => value is T
): Promise<T | string> {
    if (file.size > 4096) {
        return 'Files must fit in 4 KiB.';
    }
    try {
        const value: ApiJsonValue = JSON.parse(await file.text());
        return validate(value) ? value : 'Invalid or unsupported ' + kind + '.';
    }
    catch {
        return 'Could not read the ' + kind + ' file.';
    }
}
