import { toError } from '../resilience/to-error.ts';

interface IndexedDbIndexDefinition {
    readonly name: string;
    readonly keyPath: string | readonly string[];
    readonly unique?: boolean;
}

export interface IndexedDbStoreDefinition<InitialRecord extends object> {
    readonly name: string;
    readonly keyPath: string;
    readonly indexes?: readonly IndexedDbIndexDefinition[];
    readonly initialRecords?: readonly InitialRecord[];
}

interface IndexedDbIndexSchema {
    readonly name: string;
    readonly keyPath: string | string[];
    readonly unique: boolean;
}

interface IndexedDbStoreSchema<InitialRecord extends object> {
    readonly name: string;
    readonly keyPath: string;
    readonly indexes: readonly IndexedDbIndexSchema[];
    readonly initialRecords: readonly InitialRecord[];
}

/** Copied values only; no live database, transaction, store or index handles reach validation. */
interface IndexedDbDatabaseMetadata {
    readonly storeNames: readonly string[];
    readonly stores: readonly IndexedDbStoreMetadata[];
}

interface IndexedDbStoreMetadata {
    readonly name: string;
    readonly keyPath: string | readonly string[] | null;
    readonly autoIncrement: boolean;
    readonly indexes: readonly IndexedDbIndexMetadata[];
}

interface IndexedDbIndexMetadata {
    readonly name: string;
    readonly keyPath: string | readonly string[];
    readonly unique: boolean;
    readonly multiEntry: boolean;
}

export interface OpenedIndexedDb {
    readonly db: IDBDatabase;
    /** Empty when the opened database is the required schema; every reason it is not otherwise. */
    readonly schemaIssues: readonly string[];
    /** The open ran an upgrade from version 0: the database did not exist. */
    readonly created: boolean;
}

export interface RebuiltIndexedDb {
    readonly db: IDBDatabase;
    /** Empty when the opened database is the required schema; every reason it is not otherwise. */
    readonly schemaIssues: readonly string[];
    /** The records this open's upgrade deleted; `undefined` when another open had already rebuilt the database. */
    readonly deletedRecords: number | undefined;
}

/** Runs inside the open's upgrade transaction; its result is the open's once the upgrade has committed. */
type IndexedDbUpgrade<Result> = (transaction: IDBTransaction, oldVersion: number) => Promise<Result> | Result;

interface OpenedIndexedDbHandle<Result> {
    readonly db: IDBDatabase;
    /** `undefined` when the open ran no upgrade. */
    readonly upgrade: Result | undefined;
}

/** Thrown when an existing database's store, key path, auto-increment, or index set is not the required schema. */
class IndexedDbSchemaMismatchError extends Error {
    constructor(reason: string) {
        super(reason);
        this.name = 'IndexedDbSchemaMismatchError';
    }
}

/** One open per uncached connection attempt; failure or versionchange permits a fresh caller-owned attempt. */
export type IndexedDbOpening = () => Promise<IDBDatabase>;

/** Accepted work can open during retirement; its owner releases this scope in a finally after all I/O. */
export interface IndexedDbOperation {
    open(): Promise<IDBDatabase>;
    release(): void;
}

export class IndexedDbConnection {
    private opening?: Promise<IDBDatabase>;
    private readonly openDatabase: IndexedDbOpening;
    private closing: Promise<void> | undefined;
    private retired = false;
    private readonly operations = new Set<Promise<void>>();

    constructor(openDatabase: IndexedDbOpening) {
        this.openDatabase = openDatabase;
    }

    get isClosed(): boolean {
        return this.retired;
    }

    async open(): Promise<IDBDatabase> {
        if (this.retired) {
            throw new Error('IndexedDB connection is closed');
        }
        return await this.readDatabase();
    }

    /** Reserve before the first await so shutdown includes work held before its database opens. */
    beginOperation(): IndexedDbOperation {
        if (this.retired) {
            throw new Error('IndexedDB connection is closed');
        }
        let finish: (() => void) | undefined;
        const completion = new Promise<void>((resolve) => {
            finish = resolve;
        });
        if (finish === undefined) {
            throw new Error('IndexedDB operation completion was not initialized');
        }
        const settle = finish;
        this.operations.add(completion);
        let released = false;
        return {
            open: async () => {
                if (released) {
                    throw new Error('IndexedDB operation is released');
                }
                return await this.readDatabase();
            },
            release: () => {
                released = true;
                this.operations.delete(completion);
                settle();
            }
        };
    }

    /** Rejects new work immediately, joins accepted work and pending opens, then releases the native handle. */
    close(): Promise<void> {
        this.retired = true;
        this.closing ??= this.closeAfterOperations();
        return this.closing;
    }

    private async closeAfterOperations(): Promise<void> {
        await Promise.allSettled([...this.operations]);
        try {
            const db = await this.opening;
            if (db !== undefined) {
                db.onversionchange = null;
                db.close();
            }
        }
        finally {
            this.opening = undefined;
        }
    }

    private async readDatabase(): Promise<IDBDatabase> {
        if (!this.opening) {
            this.opening = this.openDatabase().then((db) => {
                db.onversionchange = () => {
                    db.onversionchange = null;
                    db.close();
                    this.opening = undefined;
                };
                return db;
            });
        }

        const opening = this.opening;
        try {
            return await opening;
        }
        catch (error) {
            if (this.opening === opening) {
                this.opening = undefined;
            }
            throw error;
        }
    }
}

/**
 * Opens the database and reports whether what it found is the required schema, without deciding
 * what a mismatch means. An existing database is not upgraded or rewritten here; a caller that
 * decides to empty it calls `rebuildIndexedDbWithValidatedStores`. The caller closes the returned
 * handle after using it or refusing its reported mismatch.
 */
export async function openIndexedDbWithValidatedStores<InitialRecord extends object>(
    dbName: string,
    definitions: readonly IndexedDbStoreDefinition<InitialRecord>[]
): Promise<OpenedIndexedDb> {
    const stores = toRequiredIndexedDbStoreSchemas(definitions);
    const opened = await openIndexedDb(dbName, undefined, (transaction, oldVersion) => {
        createIndexedDbStores(transaction.db, stores);
        return oldVersion === 0;
    });
    return {
        db: opened.db,
        schemaIssues: readIndexedDbSchemaIssues(opened.db, stores),
        created: opened.upgrade ?? false
    };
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
    const opened = await openIndexedDb(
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

/** The same open for a caller whose contract is that a schema mismatch is a defect, not an outcome. */
export async function openIndexedDbWithStores<InitialRecord extends object>(
    dbName: string,
    definitions: readonly IndexedDbStoreDefinition<InitialRecord>[]
): Promise<IDBDatabase> {
    const opened = await openIndexedDbWithValidatedStores(dbName, definitions);
    if (opened.schemaIssues.length === 0) {
        return opened.db;
    }
    opened.db.close();
    throw new IndexedDbSchemaMismatchError(opened.schemaIssues[0]);
}

function toRequiredIndexedDbStoreSchemas<InitialRecord extends object>(
    definitions: readonly IndexedDbStoreDefinition<InitialRecord>[]
): readonly IndexedDbStoreSchema<InitialRecord>[] {
    if (typeof indexedDB === 'undefined') {
        throw new Error('IndexedDB is not supported in this environment');
    }
    const stores = definitions.map(toIndexedDbStoreSchema);
    const issues = validateIndexedDbStoreNames(stores);
    if (issues.length > 0) {
        throw new Error(issues[0]);
    }
    return stores;
}

function toIndexedDbStoreSchema<InitialRecord extends object>(
    definition: IndexedDbStoreDefinition<InitialRecord>
): IndexedDbStoreSchema<InitialRecord> {
    return {
        name: definition.name,
        keyPath: definition.keyPath,
        indexes: (definition.indexes ?? []).map((index) => ({
            name: index.name,
            keyPath: typeof index.keyPath === 'string'
                ? index.keyPath
                : [...index.keyPath],
            unique: index.unique ?? false
        })),
        initialRecords: [...(definition.initialRecords ?? [])]
    };
}

function validateIndexedDbStoreNames(
    stores: readonly IndexedDbStoreSchema<object>[]
): readonly string[] {
    const names = new Set(stores.map((store) => store.name));
    return stores.length === 0 || names.size !== stores.length
        ? ['IndexedDB schema requires distinct store names']
        : [];
}

/** Closes the handle when its schema cannot be read; the caller owns it otherwise. */
function readIndexedDbSchemaIssues(
    db: IDBDatabase,
    stores: readonly IndexedDbStoreSchema<object>[]
): readonly string[] {
    db.onversionchange = () => db.close();
    try {
        return validateIndexedDbDatabaseSchema(readIndexedDbDatabaseMetadata(db, stores), stores);
    }
    catch (error) {
        db.close();
        throw error;
    }
}

/** Captures native metadata and owns its transaction/getter failures; a name mismatch needs no transaction. */
function readIndexedDbDatabaseMetadata(
    db: IDBDatabase,
    stores: readonly IndexedDbStoreSchema<object>[]
): IndexedDbDatabaseMetadata {
    const storeNames = [...db.objectStoreNames];
    return {
        storeNames,
        stores: hasMatchingIndexedDbStoreNames(storeNames, stores)
            ? stores.map((store) => readIndexedDbStoreMetadata(db, store.name))
            : []
    };
}

function readIndexedDbStoreMetadata(db: IDBDatabase, storeName: string): IndexedDbStoreMetadata {
    const store = db.transaction(storeName).objectStore(storeName);
    const keyPath = store.keyPath;
    return {
        name: storeName,
        keyPath: keyPath === null || typeof keyPath === 'string' ? keyPath : [...keyPath],
        autoIncrement: store.autoIncrement,
        indexes: [...store.indexNames].map((name) => {
            const index = store.index(name);
            const keyPath = index.keyPath;
            return {
                name,
                keyPath: typeof keyPath === 'string' ? keyPath : [...keyPath],
                unique: index.unique,
                multiEntry: index.multiEntry
            };
        })
    };
}

function hasMatchingIndexedDbStoreNames(
    names: readonly string[],
    stores: readonly IndexedDbStoreSchema<object>[]
): boolean {
    return names.length === stores.length && stores.every((store) => names.includes(store.name));
}

/** Every reason the captured database is not the required schema; empty means it is. */
function validateIndexedDbDatabaseSchema(
    metadata: IndexedDbDatabaseMetadata,
    stores: readonly IndexedDbStoreSchema<object>[]
): readonly string[] {
    if (!hasMatchingIndexedDbStoreNames(metadata.storeNames, stores)) {
        return ['IndexedDB database stores do not match the required schema'];
    }
    return stores.flatMap((store, position) => validateIndexedDbStoreSchema(metadata.stores[position], store));
}

function validateIndexedDbStoreSchema(
    metadata: IndexedDbStoreMetadata,
    store: IndexedDbStoreSchema<object>
): readonly string[] {
    const issues: string[] = [];
    if (!isEqualKeyPath(metadata.keyPath, store.keyPath)) {
        issues.push(
            `IndexedDB store "${store.name}" has key path "${formatKeyPath(metadata.keyPath)}"; ` +
                `expected "${store.keyPath}"`
        );
    }
    if (metadata.autoIncrement) {
        issues.push(`IndexedDB store "${store.name}" auto-increment does not match its required schema`);
    }
    if (
        metadata.indexes.length !== store.indexes.length ||
        store.indexes.some((index) =>
            !isMatchingIndex(metadata.indexes.find((actual) => actual.name === index.name), index)
        )
    ) {
        issues.push(`IndexedDB indexes for "${store.name}" do not match their required schema`);
    }
    return issues;
}

function formatKeyPath(keyPath: string | readonly string[] | null): string {
    if (keyPath === null) {
        return 'null';
    }
    return typeof keyPath === 'string' ? keyPath : keyPath.join(',');
}

/**
 * An open that names a version can be blocked by a connection that stays open. It is then refused at once; the
 * upgrade that would run once the blocker closes is aborted, so a refused open changes nothing.
 */
async function openIndexedDb<Result>(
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
            try {
                upgrading = Promise.resolve(upgrade(request.transaction!, event.oldVersion));
                upgrading.catch((error: unknown) => {
                    upgradeError = toError(error);
                });
            }
            catch (error) {
                upgradeError = toError(error);
                request.transaction!.abort();
            }
        };
        request.onsuccess = () => refused ? request.result.close() : resolve(request.result);
        request.onerror = () => reject(upgradeError ?? request.error ?? new Error('IndexedDB open failed'));
    });
    return { db, upgrade: upgrading === undefined ? undefined : await upgrading };
}

function createIndexedDbStores<InitialRecord extends object>(
    db: IDBDatabase,
    stores: readonly IndexedDbStoreSchema<InitialRecord>[]
): void {
    for (const store of stores) {
        createIndexedDbStore(db, store);
    }
}

/**
 * Counts every record of every existing store, then deletes those stores and creates the required ones, all in the
 * upgrade transaction: the deletion runs in the last count's callback, while the transaction is still active.
 */
function rebuildIndexedDbStores<InitialRecord extends object>(
    transaction: IDBTransaction,
    stores: readonly IndexedDbStoreSchema<InitialRecord>[]
): Promise<number> {
    const db = transaction.db;
    const existing = [...db.objectStoreNames];
    return new Promise<number>((resolve, reject) => {
        let deletedRecords = 0;
        let counting = existing.length;
        const recreate = (): void => {
            try {
                for (const name of existing) {
                    db.deleteObjectStore(name);
                }
                createIndexedDbStores(db, stores);
                resolve(deletedRecords);
            }
            catch (error) {
                reject(toError(error));
                transaction.abort();
            }
        };
        if (counting === 0) {
            recreate();
            return;
        }
        for (const name of existing) {
            const count = transaction.objectStore(name).count();
            count.onsuccess = () => {
                deletedRecords += count.result;
                counting -= 1;
                if (counting === 0) {
                    recreate();
                }
            };
            count.onerror = () => reject(count.error ?? new Error(`IndexedDB count of "${name}" failed`));
        }
    });
}

function createIndexedDbStore<InitialRecord extends object>(
    db: IDBDatabase,
    store: IndexedDbStoreSchema<InitialRecord>
): void {
    const objectStore = db.createObjectStore(store.name, { keyPath: store.keyPath });
    for (const index of store.indexes) {
        objectStore.createIndex(index.name, index.keyPath, { unique: index.unique });
    }
    for (const record of store.initialRecords) {
        objectStore.put(record);
    }
}

function isMatchingIndex(
    actual: IndexedDbIndexMetadata | undefined,
    definition: IndexedDbIndexSchema
): boolean {
    return actual !== undefined && actual.unique === definition.unique &&
        actual.multiEntry === false &&
        isEqualKeyPath(actual.keyPath, definition.keyPath);
}

function isEqualKeyPath(
    actual: string | readonly string[] | null,
    expected: string | readonly string[]
): boolean {
    if (actual === null) {
        return false;
    }
    if (typeof actual === 'string' || typeof expected === 'string') {
        return actual === expected;
    }
    return actual.length === expected.length &&
        actual.every((part, index) => part === expected[index]);
}
