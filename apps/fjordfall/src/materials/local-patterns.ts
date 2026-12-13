import { rallar } from '@shared-web/browser/rallar.ts';
import { isPatternFile, type PatternFile } from './pattern-file.ts';

export interface SavedPattern {
    readonly id: string;
    readonly file: PatternFile;
}
export type PatternChange = { readonly add: PatternFile; } | { readonly remove: string; };
export async function localPatterns(change?: PatternChange): Promise<SavedPattern[]> {
    const store = await rallar.data.open<PatternFile>('patterns', {
        dbName: 'fjordfall-patterns',
        scope: 'app',
        hydrate: 'eager',
        durability: 'write-through',
        sync: false,
        isValid: isPatternFile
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
