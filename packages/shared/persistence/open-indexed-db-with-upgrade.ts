import { toError } from '../resilience/to-error.ts';

/** Runs inside the open's upgrade transaction; its result is the open's once the upgrade has committed. */
export type IndexedDbUpgrade<Result> = (transaction: IDBTransaction, oldVersion: number) => Promise<Result> | Result;

export interface OpenedIndexedDbHandle<Result> {
    readonly db: IDBDatabase;
    /** `undefined` when the open ran no upgrade. */
    readonly upgrade: Result | undefined;
}

/**
 * An open that names a version can be blocked by a connection that stays open. It is then refused at once; the
 * upgrade that would run once the blocker closes is aborted, so a refused open changes nothing. An upgrade that throws
 * or rejects aborts its transaction as well, and the open rejects with its error.
 */
export async function openIndexedDbWithUpgrade<Result>(
    dbName: string,
    version: number | undefined,
    upgrade: IndexedDbUpgrade<Result>
): Promise<OpenedIndexedDbHandle<Result>> {
    let upgrading: Promise<Result> | undefined;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, version);
        let upgradeError: Error | undefined;
        let refused = false;
        request.onblocked = () => {
            refused = true;
            reject(new Error(`IndexedDB upgrade of "${dbName}" is blocked by a connection that stays open`));
        };
        request.onupgradeneeded = (event) => {
            if (refused) {
                request.transaction!.abort();
                return;
            }
            const transaction = request.transaction!;
            upgrading = new Promise<Result>((resolveUpgrade) => resolveUpgrade(upgrade(transaction, event.oldVersion)));
            upgrading.catch((error) => {
                upgradeError = toError(error);
                abortUnfinishedUpgrade(transaction);
            });
        };
        request.onsuccess = () => refused ? request.result.close() : resolve(request.result);
        request.onerror = () => reject(upgradeError ?? request.error ?? new Error('IndexedDB open failed'));
    });
    try {
        return { db, upgrade: upgrading === undefined ? undefined : await upgrading };
    }
    catch (error) {
        db.close();
        throw error;
    }
}

/** An upgrade that rejects after its transaction committed can no longer be undone; its open then closes the handle. */
function abortUnfinishedUpgrade(transaction: IDBTransaction): void {
    try {
        transaction.abort();
    }
    catch {
        // The transaction already committed or aborted.
    }
}
