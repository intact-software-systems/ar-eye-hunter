import { readIndexedDbTransaction } from './indexed-db-request.ts';
import type { IndexedDbTransactionTimings } from './indexed-db-transaction-timings.ts';
import { openIndexedDbWithUpgrade } from './open-indexed-db-with-upgrade.ts';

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

export interface IndexedDbStoreSchema<InitialRecord extends object> {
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
    /** Absent unless diagnostics are on: then nothing listens to the transactions of the database it opens. */
    private readonly transactionObservation: IndexedDbTransactionTimings.Observation | undefined;
    private closing: Promise<void> | undefined;
    private retired = false;
    private readonly operations = new Set<Promise<void>>();

    constructor(openDatabase: IndexedDbOpening, transactionObservation?: IndexedDbTransactionTimings.Observation) {
        this.openDatabase = openDatabase;
        this.transactionObservation = transactionObservation;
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
                this.transactionObservation?.timings.observe(db, this.transactionObservation.owner);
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
    const opened = await openIndexedDbWithUpgrade(dbName, undefined, (transaction, oldVersion) => {
        createIndexedDbStores(transaction.db, stores);
        return oldVersion === 0;
    });
    return {
        db: opened.db,
        schemaIssues: await readIndexedDbSchemaIssues(opened.db, stores),
        created: opened.upgrade ?? false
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

export function toRequiredIndexedDbStoreSchemas<InitialRecord extends object>(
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

/**
 * Closes the handle when its schema cannot be read; the caller owns it otherwise. Resolves once every metadata
 * transaction has completed: WebKit, and Chromium under load, report a connection closed with a transaction still in
 * flight as blocking a version change, so a caller may close this handle and open the next version at once.
 */
export async function readIndexedDbSchemaIssues(
    db: IDBDatabase,
    stores: readonly IndexedDbStoreSchema<object>[]
): Promise<readonly string[]> {
    db.onversionchange = () => db.close();
    try {
        return validateIndexedDbDatabaseSchema(await readIndexedDbDatabaseMetadata(db, stores), stores);
    }
    catch (error) {
        db.close();
        throw error;
    }
}

/** Captures native metadata and owns its transaction/getter failures; a name mismatch needs no transaction. */
async function readIndexedDbDatabaseMetadata(
    db: IDBDatabase,
    stores: readonly IndexedDbStoreSchema<object>[]
): Promise<IndexedDbDatabaseMetadata> {
    const storeNames = [...db.objectStoreNames];
    return {
        storeNames,
        stores: hasMatchingIndexedDbStoreNames(storeNames, stores)
            ? await Promise.all(stores.map((store) => readIndexedDbStoreMetadata(db, store.name)))
            : []
    };
}

async function readIndexedDbStoreMetadata(db: IDBDatabase, storeName: string): Promise<IndexedDbStoreMetadata> {
    const transaction = db.transaction(storeName);
    return await readIndexedDbTransaction(
        transaction,
        async () => toIndexedDbStoreMetadata(transaction.objectStore(storeName))
    );
}

function toIndexedDbStoreMetadata(store: IDBObjectStore): IndexedDbStoreMetadata {
    const keyPath = store.keyPath;
    return {
        name: store.name,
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

export function createIndexedDbStores<InitialRecord extends object>(
    db: IDBDatabase,
    stores: readonly IndexedDbStoreSchema<InitialRecord>[]
): void {
    for (const store of stores) {
        createIndexedDbStore(db, store);
    }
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
