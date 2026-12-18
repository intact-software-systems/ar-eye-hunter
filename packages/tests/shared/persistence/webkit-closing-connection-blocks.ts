import * as FakeIndexedDb from 'fake-indexeddb';
import { vi } from 'vitest';

/**
 * WebKit, and Chromium under load, fire `blocked` at an open that names a version while a connection closed with a
 * transaction still unfinished finishes it; fake-indexeddb, like Firefox, waits without it. From this call to the
 * test's `vi.restoreAllMocks()`, fake-indexeddb answers as WebKit does.
 */
export function startWebKitClosingConnectionBlocks(): void {
    const unfinishedOfConnection = new WeakMap<IDBDatabase, Set<IDBTransaction>>();
    const unfinishedOfClosedConnections = new Map<string, Set<IDBTransaction>>();
    const transaction = FakeIndexedDb.IDBDatabase.prototype.transaction;
    const close = FakeIndexedDb.IDBDatabase.prototype.close;
    const open = FakeIndexedDb.IDBFactory.prototype.open;
    vi.spyOn(FakeIndexedDb.IDBDatabase.prototype, 'transaction').mockImplementation(
        function (this: IDBDatabase, ...input: Parameters<IDBDatabase['transaction']>) {
            const started = transaction.apply(this, input);
            const unfinished = unfinishedOfConnection.get(this) ?? new Set<IDBTransaction>();
            unfinishedOfConnection.set(this, unfinished.add(started));
            const finish = () => {
                unfinished.delete(started);
                unfinishedOfClosedConnections.get(this.name)?.delete(started);
            };
            started.addEventListener('complete', finish);
            started.addEventListener('abort', finish);
            return started;
        }
    );
    vi.spyOn(FakeIndexedDb.IDBDatabase.prototype, 'close').mockImplementation(function (this: IDBDatabase) {
        const closed = unfinishedOfClosedConnections.get(this.name) ?? new Set<IDBTransaction>();
        unfinishedOfConnection.get(this)?.forEach((unfinished) => closed.add(unfinished));
        unfinishedOfClosedConnections.set(this.name, closed);
        close.apply(this);
    });
    vi.spyOn(FakeIndexedDb.IDBFactory.prototype, 'open').mockImplementation(
        function (this: IDBFactory, name: string, version?: number) {
            const request = open.call(this, name, version);
            if (version !== undefined && (unfinishedOfClosedConnections.get(name)?.size ?? 0) > 0) {
                queueMicrotask(() => request.dispatchEvent(new FakeIndexedDb.IDBVersionChangeEvent('blocked')));
            }
            return request;
        }
    );
}
