import { readALBrowserLocks } from '@shared/alm/storage/al-browser-locks.ts';
import {
    readIndexedDbRequest,
    readIndexedDbTransaction,
    waitForIndexedDbTransaction
} from '@shared/persistence/indexed-db-request.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { decodeSigningKeyPair } from '@shared/signature/decode-signing-key-pair.ts';
import type { SigningKeyPair } from '@shared/signature/ecdsa-p256-signature.ts';
import type {
    DurablePublicationKeyStore,
    PublicationKeyStore,
    PublicationKeyStoreFailure
} from '@shared/signature/publication-key-store.ts';
import type { SessionKeyPairChannel } from '@shared/signature/session-key-pair-channel.ts';
import { TabSharedPublicationKeyStore } from '@shared/signature/tab-shared-publication-key-store.ts';

const PUBLICATION_KEY_DB_NAME = 'rallar-publication-keys';
const PUBLICATION_KEY_STORE_NAME = 'session-key-pairs';

/**
 * How long a page that cannot trust IndexedDB waits for its session's other live pages to answer, and then for other
 * new pairs. A page busy for longer is not heard.
 */
const PUBLICATION_KEY_PAGE_WAIT_MS = 200;

interface StoredPublicationKeyPair {
    readonly sessionId: string;
    readonly keyPair: SigningKeyPair;
}

/**
 * The browser's session key pairs: kept in IndexedDB across reloads, and settled with the session's other live pages
 * of this origin over a `BroadcastChannel` where IndexedDB fails, so every page of the session signs with one pair.
 */
export function createDefaultPublicationKeyStore(): PublicationKeyStore {
    return new TabSharedPublicationKeyStore({
        durable: createIndexedDbPublicationKeyStore(),
        openPort: openPublicationKeyChannelPort,
        locks: readPublicationKeyLocks(),
        timers: createDefaultTimers(),
        waitMs: PUBLICATION_KEY_PAGE_WAIT_MS
    });
}

/** The global `BroadcastChannel`, behind the same missing-API guard as the Rallar Data, CRDT and ALM channels. */
function openPublicationKeyChannelPort(name: string): SessionKeyPairChannel.Port | undefined {
    return typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(name);
}

/**
 * The page's `navigator.locks`: its exclusive locks as ALM reads them, its shared holds and its query. A hold ends when
 * its page closes; a hold the runtime refuses marks nothing, as in a runtime without Web Locks.
 */
function readPublicationKeyLocks(): TabSharedPublicationKeyStore.Locks | undefined {
    const exclusive = readALBrowserLocks();
    const locks = globalThis.navigator?.locks;
    if (exclusive === undefined || typeof locks?.query !== 'function') {
        return undefined;
    }
    return {
        exclusive,
        readHeld: async (name) => {
            const { held = [], pending = [] } = await locks.query();
            return [...held, ...pending].some((lock) => lock.name === name);
        },
        startSharedHold: (name) => {
            const hold = Promise.withResolvers<void>();
            locks.request(name, { mode: 'shared' }, async () => await hold.promise).catch(() => {});
            return () => hold.resolve();
        }
    };
}

/**
 * The session key pairs every page of this origin shares, in IndexedDB, structured-cloned with their non-extractable
 * private keys. A pair outlives its session: one per session this browser held, until site data is cleared.
 */
export function createIndexedDbPublicationKeyStore(): DurablePublicationKeyStore {
    const connection = new IndexedDbConnection(() =>
        openIndexedDbWithStores(PUBLICATION_KEY_DB_NAME, [{ name: PUBLICATION_KEY_STORE_NAME, keyPath: 'sessionId' }])
    );
    return {
        read: (sessionId) =>
            runPublicationKeyStoreOperation(async () =>
                await readStoredPublicationKeyPair(await connection.open(), sessionId)
            ),
        write: (sessionId, keyPair) =>
            runPublicationKeyStoreOperation(async () => {
                await writeFirstPublicationKeyPair(await connection.open(), { sessionId, keyPair });
                return Either.ofRight('stored');
            })
    };
}

async function runPublicationKeyStoreOperation<Result>(
    operation: () => Promise<Either<PublicationKeyStoreFailure, Result>>
): Promise<Either<PublicationKeyStoreFailure, Result>> {
    if (typeof indexedDB === 'undefined') {
        return Either.ofLeft({
            kind: 'storage-unavailable',
            detail: 'IndexedDB is not supported in this environment.'
        });
    }
    try {
        return await operation();
    }
    catch (error) {
        return Either.ofLeft({ kind: 'storage-failed', detail: toError(error).message });
    }
}

async function readStoredPublicationKeyPair(
    db: IDBDatabase,
    sessionId: string
): Promise<Either<PublicationKeyStoreFailure, SigningKeyPair | null>> {
    const transaction = db.transaction(PUBLICATION_KEY_STORE_NAME, 'readonly');
    const decoded = decodeStoredPublicationKeyPair(
        await readIndexedDbTransaction(
            transaction,
            async () => await readIndexedDbRequest(transaction.objectStore(PUBLICATION_KEY_STORE_NAME).get(sessionId))
        ),
        sessionId
    );
    if (decoded.left === 'undecodable') {
        console.warn(`The stored publication key pair of ${sessionId} does not decode; it is read as absent.`);
    }
    return Either.ofRight(decoded.right ?? null);
}

/**
 * One read-write transaction, so of two pages writing at once only the first stores its pair; a stored record that
 * does not decode counts as none, so the first valid pair replaces it.
 */
async function writeFirstPublicationKeyPair(db: IDBDatabase, stored: StoredPublicationKeyPair): Promise<void> {
    const transaction = db.transaction(PUBLICATION_KEY_STORE_NAME, 'readwrite');
    const completed = waitForIndexedDbTransaction(transaction);
    const store = transaction.objectStore(PUBLICATION_KEY_STORE_NAME);
    const existing = store.get(stored.sessionId);
    existing.onsuccess = () => {
        if (decodeStoredPublicationKeyPair(existing.result, stored.sessionId).right === undefined) {
            store.put(stored);
        }
    };
    await completed;
}

/** The session's pair, or why there is none: no record, or a record that is not a P-256 signing pair of this session. */
function decodeStoredPublicationKeyPair(
    value: unknown,
    sessionId: string
): Either<'absent' | 'undecodable', SigningKeyPair> {
    if (value === undefined) {
        return Either.ofLeft('absent');
    }
    const stored = value as Partial<StoredPublicationKeyPair> | null;
    const keyPair = stored?.sessionId === sessionId ? decodeSigningKeyPair(stored.keyPair) : undefined;
    return keyPair === undefined ? Either.ofLeft('undecodable') : Either.ofRight(keyPair);
}
