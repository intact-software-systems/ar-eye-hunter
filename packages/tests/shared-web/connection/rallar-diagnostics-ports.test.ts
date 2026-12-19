import * as FakeIndexedDb from 'fake-indexeddb';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';
import { TimerLagHistory } from '@shared/runtime-health/timer-lag-history.ts';

describe('the page\'s IndexedDB transaction recorder', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('is absent unless the page asks to record transactions, so a connection built from it wraps nothing', async () => {
        vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
        const ports = toRallarDiagnosticsPorts({ outboundDiagnostics: () => {}, recordIndexedDbTransactions: false });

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

    it('is one recorder exactly when the page asks to record transactions', () => {
        const ports = toRallarDiagnosticsPorts({ recordIndexedDbTransactions: true });

        expect(ports.transactionTimings).toBeInstanceOf(IndexedDbTransactionTimings);
    });

    it('samples the main thread\'s delay beside the recorder, and only once a connection starts it', () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });

        const ports = toRallarDiagnosticsPorts({ recordIndexedDbTransactions: true });

        expect(ports.mainThreadDelay).toBeInstanceOf(TimerLagHistory);
        expect(vi.getTimerCount()).toBe(0);
        expect(toRallarDiagnosticsPorts({ recordIndexedDbTransactions: false }).mainThreadDelay).toBeUndefined();
    });
});
