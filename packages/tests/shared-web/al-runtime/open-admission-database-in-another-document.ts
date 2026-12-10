import { vi } from 'vitest';

import type { OpenIndexedDbAdmissionDatabaseInput } from '@shared/alm/open-indexed-db-admission-database.ts';

/**
 * A fresh instance of the opener's module: another document, such as a tab of another build, which shares the
 * origin's databases but has not opened any of them in this document.
 */
export async function importAdmissionOpenerOfAnotherDocument(): Promise<typeof import('@shared/alm/open-indexed-db-admission-database.ts')> {
    vi.resetModules();
    return await import('@shared/alm/open-indexed-db-admission-database.ts');
}

export async function openAdmissionDatabaseInAnotherDocument(input: OpenIndexedDbAdmissionDatabaseInput): Promise<IDBDatabase> {
    return await (await importAdmissionOpenerOfAnotherDocument()).openIndexedDbAdmissionDatabase(input);
}
