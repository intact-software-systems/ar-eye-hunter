import { LatestRepository } from '../cache/LatestRepository.ts';
import { readIndexedDbRequest, readIndexedDbTransaction } from '../persistence/indexed-db-request.ts';
import {
    openIndexedDbWithValidatedStores,
    type IndexedDbStoreDefinition,
    type OpenedIndexedDb
} from '../persistence/open-indexed-db.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '../persistence/PersistenceProvider.ts';
import {
    rebuildIndexedDbWithValidatedStores,
    type RebuiltIndexedDb
} from '../persistence/rebuild-indexed-db-with-validated-stores.ts';
import { toIndexedDbQueueStoreDefinition } from '../queuebox/indexed-db-queue-box-store.ts';
import { toError } from '../resilience/to-error.ts';
import { decodeALAdmissionStoredValue } from './al-admission-backend.ts';
import { ALAdmissionCorruptionError, decodeALAdmissionValue } from './al-admission-decoder.ts';
import { decodeALAdmissionString } from './al-admission-value-validation.ts';
import type { ALStorageConnectStoreOpening } from './storage/al-storage-connect-openings.ts';
import { ALStorageUnavailableError, toALStorageFailure } from './storage/al-storage-unavailable.ts';

export const AL_ADMISSION_WORK_STORE_NAME = 'alm-work';

export const AL_ADMISSION_SCHEMA_KEY = '__rallar_al_schema__';
/**
 * Bump for an index or store change: a page's first open of a database of another id empties it. The stored-row
 * shape check fails a change to a row's decoder that keeps this id and carries no review record (D1134, D1137);
 * whether that narrows D974's "No bump" for a field-level change awaits a ruling (docs/rallar-alm-upgrade-rule.md).
 */
export const AL_ADMISSION_SCHEMA_ID = 'rallar-alm-2026-12-lease-order';
export const AL_ADMISSION_EXPIRY_INDEX_NAME = 'expireAtTimestamp';

/**
 * The database was emptied and recreated, so every row it held is gone.
 * - `other-context`: another context deleted and recreated it; this opener observed the recreation after a
 *   `versionchange` closed this document's connection.
 * - `schema-mismatch`: this document's first open of it found another schema and emptied it in place.
 *   `foundSchemaId` is the schema id it held (`null` when none decoded) and `deletedRecords` every record of
 *   every store it deleted, the identity row included.
 */
export type ALStorageResetEvent =
    | Readonly<{ dbName: string; schemaId: string; reason: 'other-context'; }>
    | Readonly<{
        dbName: string;
        schemaId: string;
        reason: 'schema-mismatch';
        foundSchemaId: string | null;
        deletedRecords: number;
    }>;

/** The opener invokes this after a reset it observed or made; callback failure closes its acquired handle. */
export type ALStorageResetSink = (event: ALStorageResetEvent) => void;

/**
 * What one open found. `created` is a first creation in this document; a creation of a database this
 * document opened before is another context's reset after a `versionchange` closed it here, and an
 * eviction without one. A reset is that, or this document's reclaim of a database of another schema. A
 * store of a connect reports what another store of that connect found (`ALStorageConnectOpenings`).
 */
export type ALStorageOpening =
    | Readonly<{ kind: 'existing'; }>
    | Readonly<{ kind: 'created'; }>
    | Readonly<{ kind: 'reset'; reason: ALStorageResetEvent['reason']; }>
    | Readonly<{ kind: 'evicted'; }>;

export interface OpenedIndexedDbAdmissionStorage {
    readonly db: IDBDatabase;
    readonly opening: ALStorageOpening;
}

export interface OpenIndexedDbAdmissionDatabaseInput {
    readonly dbName: string;
    readonly storeName: string;
    readonly schemaId: string;
    readonly onStorageReset: ALStorageResetSink;
    /** Absent for an open that serves no store of a connect, such as a cleanup or a standalone pair. */
    readonly connectOpening?: ALStorageConnectStoreOpening;
}

/**
 * A database of another schema that this open may not reclaim: this document opened it before, so another context
 * replaced it since. It is the storage failure `superseded` (D1116 Q4).
 */
export class ALStorageSchemaMismatchError extends ALStorageUnavailableError {
    constructor(dbName: string, issues: readonly string[]) {
        super({ cause: 'superseded', detail: toSchemaMismatchDetail(dbName, issues) });
        this.name = 'ALStorageSchemaMismatchError';
    }
}

/**
 * What this document saw of each admission database: that it opened it, whether a `versionchange` closed it since,
 * whether an open that served no connect reclaimed it and no connect has opened it since, and whether it refused it
 * after another build reclaimed it. It tells another context's reset from an eviction; what a connect found stays
 * with that connect. A refusal is final for the document: a later reclaim back by a page of this build empties the
 * database again, which this document did not see.
 */
type DocumentAdmissionDatabase =
    | Readonly<{ kind: 'opened' | 'versionchange' | 'reclaimed'; }>
    | Readonly<{ kind: 'superseded'; refusal: ALStorageSchemaMismatchError; }>;

/** What an open found of a database's schema: every reason it is not the required one, and the schema id it holds. */
interface FoundAdmissionSchema {
    readonly issues: readonly string[];
    /** `null` when the database holds no identity row, or one that does not decode. */
    readonly schemaId: string | null;
}

const DOCUMENT_ADMISSION_DATABASES = new LatestRepository<string, DocumentAdmissionDatabase>();

export function createPassThroughALStorageResetSink(): ALStorageResetSink {
    return () => {};
}

/**
 * The owners that keep memory of one store pair's rows, told when its database was deleted and
 * recreated so they forget it. The pair's composition notifies; each owner adds and removes itself.
 */
export class ALStorageResetListeners {
    private readonly listeners = new Set<ALStorageResetSink>();

    /** Returns the removal of this listener, for its owner's dispose. */
    add(listener: ALStorageResetSink): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    notify(event: ALStorageResetEvent): void {
        for (const listener of this.listeners) {
            listener(event);
        }
    }
}

/** Creates an absent database and reclaims one of another schema; see `openIndexedDbAdmissionStorage`. */
export async function openIndexedDbAdmissionDatabase(
    input: OpenIndexedDbAdmissionDatabaseInput
): Promise<IDBDatabase> {
    return (await openIndexedDbAdmissionStorage(input)).db;
}

/**
 * Creates an absent database. A database of another schema, in either direction, is emptied and recreated at this
 * document's first open of it, and the reset states what it found and deleted; a document that opened it before
 * refuses it and keeps it, so two builds cannot empty it in turn, and refuses every later open with the same error
 * without opening it. A schema that cannot be read is a storage failure and keeps the database.
 */
export async function openIndexedDbAdmissionStorage(
    input: OpenIndexedDbAdmissionDatabaseInput
): Promise<OpenedIndexedDbAdmissionStorage> {
    if (typeof indexedDB === 'undefined') {
        throw new ALStorageUnavailableError({
            cause: 'missing',
            detail: 'IndexedDB is not available in this environment'
        });
    }
    const seen = DOCUMENT_ADMISSION_DATABASES.read(input.dbName);
    if (seen?.kind === 'superseded') {
        throw seen.refusal;
    }
    const opened = await openAdmissionStores(input);
    const found = await readFoundAdmissionSchemaOrClose(opened.db, opened.schemaIssues, input);
    if (found.issues.length === 0) {
        const opening = toALStorageOpening(opened.created, seen);
        if (opening.kind === 'reset') {
            writeStorageResetOrClose(input, opened.db, {
                dbName: input.dbName,
                schemaId: input.schemaId,
                reason: 'other-context'
            });
        }
        return initAdmissionStorageOpening(input, opened.db, opening);
    }
    opened.db.close();
    if (seen !== undefined) {
        throw writeSupersededRefusal(input.dbName, found.issues);
    }
    return await reclaimAdmissionStorage(input, opened.db.version, found.schemaId);
}

/**
 * Another open, of this document or another, may have reclaimed the database to the same version first: this one
 * then runs no upgrade and reports what it finds, which is `existing` when that open was of this schema. An open of
 * another build that got there first is `open-failed`: this document has still not opened the database, so its
 * readiness tries again and that open reclaims it.
 */
async function reclaimAdmissionStorage(
    input: OpenIndexedDbAdmissionDatabaseInput,
    foundVersion: number,
    foundSchemaId: string | null
): Promise<OpenedIndexedDbAdmissionStorage> {
    const rebuilt = await rebuildAdmissionStores(input, foundVersion);
    const found = await readFoundAdmissionSchemaOrClose(rebuilt.db, rebuilt.schemaIssues, input);
    if (found.issues.length > 0) {
        rebuilt.db.close();
        throw toOpenFailedError(input.dbName, new Error(toSchemaMismatchDetail(input.dbName, found.issues)));
    }
    if (rebuilt.deletedRecords === undefined) {
        return initAdmissionStorageOpening(input, rebuilt.db, { kind: 'existing' });
    }
    writeStorageResetOrClose(input, rebuilt.db, {
        dbName: input.dbName,
        schemaId: input.schemaId,
        reason: 'schema-mismatch',
        foundSchemaId,
        deletedRecords: rebuilt.deletedRecords
    });
    return initAdmissionStorageOpening(input, rebuilt.db, { kind: 'reset', reason: 'schema-mismatch' });
}

function writeSupersededRefusal(dbName: string, issues: readonly string[]): ALStorageSchemaMismatchError {
    const refusal = new ALStorageSchemaMismatchError(dbName, issues);
    DOCUMENT_ADMISSION_DATABASES.set(dbName, { kind: 'superseded', refusal });
    return refusal;
}

function toSchemaMismatchDetail(dbName: string, issues: readonly string[]): string {
    return `ALM storage "${dbName}" does not match its required schema: ${issues.join('; ')}`;
}

function toALStorageOpening(created: boolean, seen: DocumentAdmissionDatabase | undefined): ALStorageOpening {
    if (!created) {
        return { kind: 'existing' };
    }
    if (seen === undefined) {
        return { kind: 'created' };
    }
    return seen.kind === 'versionchange' ? { kind: 'reset', reason: 'other-context' } : { kind: 'evicted' };
}

/**
 * Decided after the open: another store of the connect may have created or reset the database meanwhile, and another
 * open of this document, such as a cleanup, may have reclaimed it.
 */
function initAdmissionStorageOpening(
    input: OpenIndexedDbAdmissionDatabaseInput,
    db: IDBDatabase,
    found: ALStorageOpening
): OpenedIndexedDbAdmissionStorage {
    const before = DOCUMENT_ADMISSION_DATABASES.read(input.dbName);
    const connect = input.connectOpening;
    DOCUMENT_ADMISSION_DATABASES.set(input.dbName, toDocumentAdmissionDatabase(found, before, connect !== undefined));
    db.addEventListener('versionchange', () => {
        DOCUMENT_ADMISSION_DATABASES.set(input.dbName, { kind: 'versionchange' });
    });
    const opening = connect === undefined
        ? found
        : connect.openings.recordStoreOpening(
            input.dbName,
            connect.storeNamespace,
            toConnectStoreOpening(found, before)
        );
    return { db, opening };
}

/** A reclaim that no connect observed is kept for the next connect, whose stores lost what it deleted. */
function toDocumentAdmissionDatabase(
    found: ALStorageOpening,
    before: DocumentAdmissionDatabase | undefined,
    servesConnect: boolean
): DocumentAdmissionDatabase {
    if (servesConnect) {
        return { kind: 'opened' };
    }
    const reclaimed = found.kind === 'reset' && found.reason === 'schema-mismatch';
    return { kind: reclaimed || before?.kind === 'reclaimed' ? 'reclaimed' : 'opened' };
}

function toConnectStoreOpening(
    found: ALStorageOpening,
    before: DocumentAdmissionDatabase | undefined
): ALStorageOpening {
    return found.kind === 'existing' && before?.kind === 'reclaimed'
        ? { kind: 'reset', reason: 'schema-mismatch' }
        : found;
}

/**
 * The open request's failure, a store that fails its name validation and a schema write that fails during
 * the upgrade are `open-failed`; what the opened stores hold is checked after it.
 */
async function openAdmissionStores(input: OpenIndexedDbAdmissionDatabaseInput): Promise<OpenedIndexedDb> {
    try {
        return await openIndexedDbWithValidatedStores(
            input.dbName,
            toAdmissionStoreDefinitions(input.storeName, input.schemaId)
        );
    }
    catch (error) {
        throw toOpenFailedError(input.dbName, toError(error));
    }
}

/** A blocked upgrade is `open-failed` as well: the database is kept and the next open tries again. */
async function rebuildAdmissionStores(
    input: OpenIndexedDbAdmissionDatabaseInput,
    foundVersion: number
): Promise<RebuiltIndexedDb> {
    try {
        return await rebuildIndexedDbWithValidatedStores(
            input.dbName,
            foundVersion,
            toAdmissionStoreDefinitions(input.storeName, input.schemaId)
        );
    }
    catch (error) {
        throw toOpenFailedError(input.dbName, toError(error));
    }
}

function toOpenFailedError(dbName: string, error: Error): ALStorageUnavailableError {
    return new ALStorageUnavailableError(
        { cause: 'open-failed', detail: `IndexedDB open of "${dbName}" failed: ${error.name}: ${error.message}` },
        { cause: error }
    );
}

function toAdmissionStoreDefinitions(
    storeName: string,
    schemaId: string
): readonly IndexedDbStoreDefinition<object>[] {
    return [
        {
            name: storeName,
            keyPath: 'key',
            indexes: [{
                name: AL_ADMISSION_EXPIRY_INDEX_NAME,
                keyPath: 'expireAtTimestamp'
            }],
            initialRecords: [toInitialSchemaRecord(schemaId)]
        },
        toIndexedDbQueueStoreDefinition(AL_ADMISSION_WORK_STORE_NAME)
    ];
}

interface IndexedDbAdmissionSchemaRecord {
    readonly key: typeof AL_ADMISSION_SCHEMA_KEY;
    readonly value: string;
    readonly expireAtTimestamp: number;
}

function toInitialSchemaRecord(schemaId: string): IndexedDbAdmissionSchemaRecord {
    return {
        key: AL_ADMISSION_SCHEMA_KEY,
        value: schemaId,
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
}

function validateFoundAdmissionSchema(
    storeIssues: readonly string[],
    foundSchemaId: string | null,
    schemaId: string
): readonly string[] {
    return foundSchemaId === schemaId ? storeIssues : [...storeIssues, 'schema identity differs or is missing'];
}

/** The identity row is the one row read across schemas; a row that does not decode names no schema. */
function decodeIndexedDbAdmissionSchemaId(value: IDBRequest['result']): string | null {
    if (value === undefined) {
        return null;
    }
    try {
        const stored = decodeALAdmissionValue(value, AL_ADMISSION_SCHEMA_KEY, decodeALAdmissionStoredValue);
        return decodeALAdmissionValue(stored.value, AL_ADMISSION_SCHEMA_KEY, decodeALAdmissionString);
    }
    catch (error) {
        if (error instanceof ALAdmissionCorruptionError) {
            return null;
        }
        throw error;
    }
}

/** Closes the handle on any failure: a read that failed keeps the database for the next open to try again. */
async function readFoundAdmissionSchemaOrClose(
    db: IDBDatabase,
    storeIssues: readonly string[],
    input: OpenIndexedDbAdmissionDatabaseInput
): Promise<FoundAdmissionSchema> {
    try {
        const schemaId = db.objectStoreNames.contains(input.storeName)
            ? decodeIndexedDbAdmissionSchemaId(await readStoredSchemaRow(db, input.storeName))
            : null;
        return { issues: validateFoundAdmissionSchema(storeIssues, schemaId, input.schemaId), schemaId };
    }
    catch (error) {
        db.close();
        throw error;
    }
}

/**
 * A read that failed is a storage failure, never a mismatch: nothing is deleted on it. It resolves once its
 * transaction has completed, so the reclaim may close this handle and open the next version at once
 * (`readIndexedDbSchemaIssues`).
 */
async function readStoredSchemaRow(db: IDBDatabase, storeName: string): Promise<IDBRequest['result']> {
    try {
        const transaction = db.transaction(storeName, 'readonly');
        return await readIndexedDbTransaction(
            transaction,
            () => readIndexedDbRequest(transaction.objectStore(storeName).get(AL_ADMISSION_SCHEMA_KEY))
        );
    }
    catch (error) {
        const failure = toError(error);
        throw new ALStorageUnavailableError({
            cause: toALStorageFailure(failure).cause,
            detail: `ALM storage "${db.name}" schema identity could not be read: ${failure.name}: ${failure.message}`
        }, { cause: failure });
    }
}

/** A sink that throws closes the handle. */
function writeStorageResetOrClose(
    input: OpenIndexedDbAdmissionDatabaseInput,
    db: IDBDatabase,
    event: ALStorageResetEvent
): void {
    try {
        input.onStorageReset(event);
    }
    catch (error) {
        db.close();
        throw error;
    }
}
