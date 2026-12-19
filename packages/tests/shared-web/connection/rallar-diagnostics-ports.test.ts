import * as FakeIndexedDb from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';

describe('the page\'s IndexedDB transaction recorder', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('is absent when the page supplies no outbound diagnostics, so a connection built from it wraps nothing', async () => {
        vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
        const ports = toRallarDiagnosticsPorts({});

        expect(ports.transactionTimings).toBeUndefined();
        expect(toRallarDiagnosticsPorts(undefined).transactionTimings).toBeUndefined();
        const connection = new IndexedDbConnection(
            () => openIndexedDbWithStores('diagnostics-off-transactions', [{ name: 'entries', keyPath: 'id' }]),
            ports.transactionTimings === undefined ? undefined : { timings: ports.transactionTimings, owner: 'outbound' }
        );
        const db = await connection.open();

        expect(Object.hasOwn(db, 'transaction')).toBe(false);
        await connection.close();
    });

    it('is one recorder exactly when the page supplies outbound diagnostics', () => {
        const ports = toRallarDiagnosticsPorts({ outboundDiagnostics: () => {} });

        expect(ports.transactionTimings).toBeInstanceOf(IndexedDbTransactionTimings);
    });
});
