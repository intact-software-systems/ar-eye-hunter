import { vi } from 'vitest';

import type { OpenIndexedDbAdmissionDatabaseInput } from '@shared/alm/open-indexed-db-admission-database.ts';

/**
 * Opens through a fresh instance of the opener's module: another document, such as a tab of another build, which
 * shares the origin's databases but has not opened any of them in this document.
 */
export async function openAdmissionDatabaseInAnotherDocument(input: OpenIndexedDbAdmissionDatabaseInput): Promise<IDBDatabase> {
    vi.resetModules();
    const otherDocument = await import('@shared/alm/open-indexed-db-admission-database.ts');
    return await otherDocument.openIndexedDbAdmissionDatabase(input);
}
