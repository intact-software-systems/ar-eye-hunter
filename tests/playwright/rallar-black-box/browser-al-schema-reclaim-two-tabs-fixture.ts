import { BROWSER_AL_RUNTIME_STORE_NAME } from '../../../packages/shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    AL_ADMISSION_SCHEMA_ID,
    AL_ADMISSION_SCHEMA_KEY,
    AL_ADMISSION_WORK_STORE_NAME,
    openIndexedDbAdmissionStorage,
    type ALStorageResetEvent
} from '../../../packages/shared/alm/open-indexed-db-admission-database.ts';
import { ALStorageUnavailableError } from '../../../packages/shared/alm/storage/al-storage-unavailable.ts';
import { LatestRepository } from '../../../packages/shared/cache/LatestRepository.ts';
import {
    readIndexedDbRequest,
    readIndexedDbTransaction,
    waitForIndexedDbTransaction
} from '../../../packages/shared/persistence/indexed-db-request.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '../../../packages/shared/persistence/PersistenceProvider.ts';

export const OLD_BUILD_SCHEMA_ID = 'rallar-alm-old-build';
const LEGACY_STORE_NAME = 'legacy-admission';

/** One page's connection that it keeps open, and when `versionchange` reached it. */
interface HeldDatabase {
    readonly db: IDBDatabase;
    readonly versionchangeAt: number[];
}

/** Module state is per document: each page of the spec imports its own copy. */
const HELD_DATABASES = new LatestRepository<string, HeldDatabase>();
const CLOSING_WRITES = new LatestRepository<string, Promise<ClosingWrite>>();

export interface DatabaseState {
    readonly version: number;
    readonly storeNames: readonly string[];
    readonly records: number;
    /** The identity row's value, `null` when the store or the row is absent. */
    readonly schemaId: string | null;
}

export interface HeldDatabaseState {
    readonly closed: boolean;
    readonly versionchangeAt: readonly number[];
}

interface AnsweredOpen {
    readonly resets: readonly ALStorageResetEvent[];
    readonly startedAt: number;
    readonly answeredAt: number;
}

export type OpenOutcome =
    | AnsweredOpen & Readonly<{ ok: true; opening: string; version: number; }>
    | AnsweredOpen & Readonly<{ ok: false; errorName: string; cause: string | null; message: string; }>;

export interface ClosingWrite {
    readonly completedAt: number;
    readonly committedPuts: number;
}

export interface VersionBumpObservation {
    readonly requestedAt: number;
    readonly blockedAt: number | null;
    readonly upgradeneededAt: number | null;
    readonly successAt: number;
    readonly oldVersion: number | null;
}

/**
 * An older build's page: the real opener under another schema id, which keeps the handle and closes it on
 * `versionchange` as the opener installs. It writes admission and work rows beside its identity row.
 */
export async function openOldBuildAdmissionDatabase(
    dbName: string,
    rows: Readonly<{ admission: number; work: number; }>
): Promise<OpenOutcome> {
    const outcome = await openAdmissionDatabase(dbName, OLD_BUILD_SCHEMA_ID);
    const held = HELD_DATABASES.read(dbName);
    if (outcome.ok && held !== undefined) {
        await writeOldBuildRows(held.db, rows);
    }
    return outcome;
}

/** A page of the current build: the real opener under `AL_ADMISSION_SCHEMA_ID`. */
export async function openCurrentBuildAdmissionDatabase(dbName: string): Promise<OpenOutcome> {
    return await openAdmissionDatabase(dbName, AL_ADMISSION_SCHEMA_ID);
}

/** An older build that wrote another store set, no identity row, and keeps its handle open on `versionchange`. */
export async function openLegacyDatabaseThatStaysOpen(dbName: string, records: number): Promise<void> {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(LEGACY_STORE_NAME, { keyPath: 'key' });
        for (let index = 0; index < records; index += 1) {
            store.put({ key: `legacy:${index}`, value: 'unsent' });
        }
    };
    const db = await readIndexedDbRequest(request);
    holdDatabase(dbName, db);
}

/** Read through the page's own held handle: an open from another page would queue behind a pending upgrade. */
export async function readHeldDatabase(dbName: string): Promise<DatabaseState & HeldDatabaseState> {
    const held = requireHeldDatabase(dbName);
    const closed = isClosedDatabase(held.db);
    const state = closed
        ? { version: held.db.version, storeNames: [...held.db.objectStoreNames], records: -1, schemaId: null }
        : await readDatabaseState(held.db);
    return { ...state, closed, versionchangeAt: [...held.versionchangeAt] };
}

export async function readDatabase(dbName: string): Promise<DatabaseState> {
    const db = await readIndexedDbRequest(indexedDB.open(dbName));
    try {
        return await readDatabaseState(db);
    }
    finally {
        db.close();
    }
}

export function closeHeldDatabase(dbName: string): void {
    HELD_DATABASES.read(dbName)?.db.close();
    HELD_DATABASES.delete(dbName);
}

/**
 * Starts a write on the admission store (the store the opener reads the schema identity from) or the work store,
 * keeps its transaction busy with a chain of puts for `busyMs`, then calls `close()` on the connection while that
 * transaction is still in flight.
 */
export function startClosingWithWriteInFlight(dbName: string, store: 'admission' | 'work', busyMs: number): number {
    const storeName = store === 'admission' ? BROWSER_AL_RUNTIME_STORE_NAME : AL_ADMISSION_WORK_STORE_NAME;
    const held = requireHeldDatabase(dbName);
    HELD_DATABASES.delete(dbName);
    const transaction = held.db.transaction(storeName, 'readwrite');
    const objectStore = transaction.objectStore(storeName);
    const busyUntil = Date.now() + busyMs;
    let puts = 0;
    const putNext = (): void => {
        const request = objectStore.put({
            key: `closing:${puts}`,
            keyString: `closing:${puts}`,
            value: 'busy',
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
        puts += 1;
        request.onsuccess = () => Date.now() < busyUntil ? putNext() : undefined;
    };
    putNext();
    CLOSING_WRITES.set(
        dbName,
        waitForIndexedDbTransaction(transaction).then(() => ({ completedAt: Date.now(), committedPuts: puts }))
    );
    held.db.close();
    return Date.now();
}

export async function readClosingWrite(dbName: string): Promise<ClosingWrite> {
    const closing = CLOSING_WRITES.read(dbName);
    if (closing === undefined) {
        throw new Error(`No closing write was started on "${dbName}"`);
    }
    return await closing;
}

/** A raw open at the next version, with every event the browser fires on the request and when. */
export async function openRawVersionBump(dbName: string, version: number): Promise<VersionBumpObservation> {
    const requestedAt = Date.now();
    let blockedAt: number | null = null;
    let upgradeneededAt: number | null = null;
    let oldVersion: number | null = null;
    const request = indexedDB.open(dbName, version);
    request.onblocked = () => {
        blockedAt = Date.now();
    };
    request.onupgradeneeded = (event) => {
        upgradeneededAt = Date.now();
        oldVersion = event.oldVersion;
    };
    const db = await readIndexedDbRequest(request);
    db.close();
    return { requestedAt, blockedAt, upgradeneededAt, successAt: Date.now(), oldVersion };
}

/** A raw database with one store, held open by this page, for the raw closing-write observation. */
export async function openRawDatabase(dbName: string): Promise<number> {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
        request.result.createObjectStore(BROWSER_AL_RUNTIME_STORE_NAME, { keyPath: 'key' });
    };
    const db = await readIndexedDbRequest(request);
    holdDatabase(dbName, db);
    return db.version;
}

async function openAdmissionDatabase(dbName: string, schemaId: string): Promise<OpenOutcome> {
    const resets: ALStorageResetEvent[] = [];
    const startedAt = Date.now();
    try {
        const opened = await openIndexedDbAdmissionStorage({
            dbName,
            storeName: BROWSER_AL_RUNTIME_STORE_NAME,
            schemaId,
            onStorageReset: (event) => resets.push(event)
        });
        closeHeldDatabase(dbName);
        holdDatabase(dbName, opened.db);
        return {
            ok: true,
            opening: toOpeningName(opened.opening),
            resets,
            version: opened.db.version,
            startedAt,
            answeredAt: Date.now()
        };
    }
    catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        return {
            ok: false,
            errorName: failure.name,
            cause: failure instanceof ALStorageUnavailableError ? failure.unavailable.cause : null,
            message: failure.message,
            resets,
            startedAt,
            answeredAt: Date.now()
        };
    }
}

function toOpeningName(opening: Readonly<{ kind: string; reason?: string; }>): string {
    return opening.reason === undefined ? opening.kind : `${opening.kind}:${opening.reason}`;
}

function holdDatabase(dbName: string, db: IDBDatabase): void {
    const held: HeldDatabase = { db, versionchangeAt: [] };
    db.addEventListener('versionchange', () => held.versionchangeAt.push(Date.now()));
    HELD_DATABASES.set(dbName, held);
}

function requireHeldDatabase(dbName: string): HeldDatabase {
    const held = HELD_DATABASES.read(dbName);
    if (held === undefined) {
        throw new Error(`This page holds no connection to "${dbName}"`);
    }
    return held;
}

/** A connection that `close()` or a `versionchange` handler closed refuses a new transaction. */
function isClosedDatabase(db: IDBDatabase): boolean {
    try {
        db.transaction([...db.objectStoreNames][0], 'readonly').abort();
        return false;
    }
    catch (error) {
        if (error instanceof DOMException && error.name === 'InvalidStateError') {
            return true;
        }
        throw error;
    }
}

async function writeOldBuildRows(db: IDBDatabase, rows: Readonly<{ admission: number; work: number; }>): Promise<void> {
    const transaction = db.transaction([BROWSER_AL_RUNTIME_STORE_NAME, AL_ADMISSION_WORK_STORE_NAME], 'readwrite');
    const completed = waitForIndexedDbTransaction(transaction);
    for (let index = 0; index < rows.admission; index += 1) {
        transaction.objectStore(BROWSER_AL_RUNTIME_STORE_NAME).put({
            key: `old-build:outbound:${index}`,
            value: 'unsent',
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    }
    for (let index = 0; index < rows.work; index += 1) {
        transaction.objectStore(AL_ADMISSION_WORK_STORE_NAME).put({ keyString: `old-build:work:${index}` });
    }
    await completed;
}

async function readDatabaseState(db: IDBDatabase): Promise<DatabaseState> {
    const storeNames = [...db.objectStoreNames].sort();
    if (storeNames.length === 0) {
        return { version: db.version, storeNames, records: 0, schemaId: null };
    }
    const transaction = db.transaction(storeNames, 'readonly');
    const counts = await readIndexedDbTransaction(
        transaction,
        () => Promise.all(storeNames.map((name) => readIndexedDbRequest(transaction.objectStore(name).count())))
    );
    const schemaId = storeNames.includes(BROWSER_AL_RUNTIME_STORE_NAME)
        ? await readSchemaId(db)
        : null;
    return { version: db.version, storeNames, records: counts.reduce((sum, count) => sum + count, 0), schemaId };
}

async function readSchemaId(db: IDBDatabase): Promise<string | null> {
    const row = await readIndexedDbRequest<{ value?: unknown; } | undefined>(
        db.transaction(BROWSER_AL_RUNTIME_STORE_NAME, 'readonly').objectStore(BROWSER_AL_RUNTIME_STORE_NAME).get(
            AL_ADMISSION_SCHEMA_KEY
        )
    );
    return typeof row?.value === 'string' ? row.value : null;
}
