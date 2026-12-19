import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import {
    AL_ADMISSION_SCHEMA_ID,
    ALStorageSchemaMismatchError,
    openIndexedDbAdmissionStorage,
    type OpenIndexedDbAdmissionDatabaseInput
} from '@shared/alm/open-indexed-db-admission-database.ts';
import { ALStorageUnavailableError } from '@shared/alm/storage/al-storage-unavailable.ts';

import {
    importAdmissionOpenerOfAnotherDocument,
    openAdmissionDatabaseInAnotherDocument
} from '../../shared-web/al-runtime/open-admission-database-in-another-document.ts';

function createAdmissionStorageInput(dbName: string): OpenIndexedDbAdmissionDatabaseInput {
    return { dbName, storeName: 'entries', schemaId: AL_ADMISSION_SCHEMA_ID, onStorageReset: () => {} };
}

describe('a document whose admission database another build reclaimed', () => {
    // D1116 Q4: superseded until the page reloads. A third page of this build that reclaims the database back empties
    // it again; this document must not adopt what it finds then as its own.
    it('still refuses the database once a page of its own build reclaimed it back', async () => {
        const input = createAdmissionStorageInput(`al-superseded-${crypto.randomUUID()}`);
        (await openIndexedDbAdmissionStorage(input)).db.close();
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'newer-schema' })).close();
        const refused = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);
        (await openAdmissionDatabaseInAnotherDocument(input)).close();

        const reopened = await openIndexedDbAdmissionStorage(input).then(({ db, opening }) => {
            db.close();
            return opening;
        }, (error: Error) => error);

        expect(refused).toBeInstanceOf(ALStorageSchemaMismatchError);
        expect(reopened).toBe(refused);
    });
});

describe('an open whose reclaim another build made first', () => {
    // The open fails as `open-failed`: what it found is no refusal of a database this document opened before.
    it('names what it found as the cause of open-failed, not as superseded', async () => {
        const input = createAdmissionStorageInput(`al-lost-reclaim-cause-${crypto.randomUUID()}`);
        (await openAdmissionDatabaseInAnotherDocument({ ...input, schemaId: 'older-schema' })).close();
        const newerBuild = await importAdmissionOpenerOfAnotherDocument();
        const newerOpening = newerBuild.openIndexedDbAdmissionStorage({ ...input, schemaId: 'newer-schema' });

        const lost = await openIndexedDbAdmissionStorage(input).catch((error: Error) => error);
        (await newerOpening).db.close();

        const issues = 'schema identity differs or is missing';
        expect(lost instanceof ALStorageUnavailableError && lost.unavailable).toEqual({
            cause: 'open-failed',
            detail: `IndexedDB open of "${input.dbName}" failed: Error: ALM storage "${input.dbName}" does not match its required schema: ${issues}`
        });
        expect(lost instanceof Error && lost.cause).not.toBeInstanceOf(ALStorageUnavailableError);
    });
});
