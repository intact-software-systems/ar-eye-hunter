import { toError } from '../resilience/to-error.ts';
import { openIndexedDbWithUpgrade } from './open-indexed-db-with-upgrade.ts';
import {
    createIndexedDbStores,
    readIndexedDbSchemaIssues,
    toRequiredIndexedDbStoreSchemas,
    type IndexedDbStoreDefinition,
    type IndexedDbStoreSchema
} from './open-indexed-db.ts';

export interface RebuiltIndexedDb {
    readonly db: IDBDatabase;
    /** Empty when the opened database is the required schema; every reason it is not otherwise. */
    readonly schemaIssues: readonly string[];
    /** The records this open's upgrade deleted; `undefined` when another open had already rebuilt the database. */
    readonly deletedRecords: number | undefined;
}

/**
 * Empties a database found at `foundVersion` and creates the required stores, in one upgrade to the next version.
 * IndexedDB orders that upgrade across every context of the origin, so an open that asks for a version another open
 * already reached runs no upgrade and reports what it finds. A connection that stays open on `versionchange` blocks
 * the upgrade: the open is then refused and abandoned, and the database is kept as it was.
 */
export async function rebuildIndexedDbWithValidatedStores<InitialRecord extends object>(
    dbName: string,
    foundVersion: number,
    definitions: readonly IndexedDbStoreDefinition<InitialRecord>[]
): Promise<RebuiltIndexedDb> {
    const stores = toRequiredIndexedDbStoreSchemas(definitions);
    const opened = await openIndexedDbWithUpgrade(
        dbName,
        foundVersion + 1,
        (transaction) => rebuildIndexedDbStores(transaction, stores)
    );
    return {
        db: opened.db,
        schemaIssues: readIndexedDbSchemaIssues(opened.db, stores),
        deletedRecords: opened.upgrade
    };
}

/** Counts every record of every existing store, then deletes those stores and creates the required ones. */
function rebuildIndexedDbStores<InitialRecord extends object>(
    transaction: IDBTransaction,
    stores: readonly IndexedDbStoreSchema<InitialRecord>[]
): Promise<number> {
    return new Promise<number>((resolve, reject) => {
        countIndexedDbRecords(transaction, reject, (deletedRecords) => {
            try {
                [...transaction.db.objectStoreNames].forEach((name) => transaction.db.deleteObjectStore(name));
                createIndexedDbStores(transaction.db, stores);
                resolve(deletedRecords);
            }
            catch (error) {
                reject(toError(error));
                transaction.abort();
            }
        });
    });
}

/**
 * Calls `counted` in the last count's callback, while the upgrade transaction is still active and may change its
 * stores; with no stores, at once.
 */
function countIndexedDbRecords(
    transaction: IDBTransaction,
    fail: (error: Error) => void,
    counted: (records: number) => void
): void {
    const storeNames = [...transaction.db.objectStoreNames];
    let records = 0;
    let pending = storeNames.length;
    if (pending === 0) {
        counted(0);
    }
    for (const name of storeNames) {
        const count = transaction.objectStore(name).count();
        count.onsuccess = () => {
            records += count.result;
            pending -= 1;
            if (pending === 0) {
                counted(records);
            }
        };
        count.onerror = () => fail(count.error ?? new Error(`IndexedDB count of "${name}" failed`));
    }
}
