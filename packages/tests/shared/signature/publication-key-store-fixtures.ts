import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import type { SigningKeyPair } from '@shared/signature/ecdsa-p256-signature.ts';
import type {
    DurablePublicationKeyStore,
    PublicationKeyStoreFailure
} from '@shared/signature/publication-key-store.ts';
import type { SessionKeyPairChannel } from '@shared/signature/session-key-pair-channel.ts';
import { TabSharedPublicationKeyStore } from '@shared/signature/tab-shared-publication-key-store.ts';

export interface InMemoryDurablePublicationKeyStoreFailures {
    readonly read?: PublicationKeyStoreFailure;
    readonly write?: PublicationKeyStoreFailure;
}

/** A browser's stored session key pairs in memory, keeping the first pair written per session, as IndexedDB does. */
export class InMemoryDurablePublicationKeyStore implements DurablePublicationKeyStore {
    readonly pairs = new Map<string, SigningKeyPair>();
    readonly #failures: InMemoryDurablePublicationKeyStoreFailures;

    constructor(failures: InMemoryDurablePublicationKeyStoreFailures = {}) {
        this.#failures = failures;
    }

    async read(sessionId: string): Promise<Either<PublicationKeyStoreFailure, SigningKeyPair | null>> {
        return this.#failures.read === undefined
            ? Either.ofRight(this.pairs.get(sessionId) ?? null)
            : Either.ofLeft(this.#failures.read);
    }

    async write(sessionId: string, keyPair: SigningKeyPair): Promise<Either<PublicationKeyStoreFailure, 'stored'>> {
        if (this.#failures.write !== undefined) {
            return Either.ofLeft(this.#failures.write);
        }
        if (!this.pairs.has(sessionId)) {
            this.pairs.set(sessionId, keyPair);
        }
        return Either.ofRight('stored');
    }
}

/** A browser's Web Locks in memory: the shared holds of the test's pages, by name. */
export class InMemoryPublicationKeyLocks implements TabSharedPublicationKeyStore.Locks {
    readonly #holds = new Map<string, number>();

    async readHeld(name: string): Promise<boolean> {
        return (this.#holds.get(name) ?? 0) > 0;
    }

    startSharedHold(name: string): () => void {
        this.#holds.set(name, (this.#holds.get(name) ?? 0) + 1);
        let held = true;
        return () => {
            if (held) {
                held = false;
                this.#holds.set(name, (this.#holds.get(name) ?? 1) - 1);
            }
        };
    }
}

/** How long a test page waits for the other pages: long enough for a microtask-delivered answer. */
export const TEST_PAGE_WAIT_MS = 50;

export interface PagePublicationKeyStoreInput {
    /** The browser's storage, shared by the test's pages; absent, a fresh one of the page's own. */
    readonly durable?: DurablePublicationKeyStore;
    /** The page's channel to the test's other pages; absent, the page reaches none. */
    readonly openPort?: SessionKeyPairChannel.OpenPort;
    /** The browser's Web Locks, shared by the test's pages; absent, the page has none. */
    readonly locks?: TabSharedPublicationKeyStore.Locks;
    readonly timers?: Timers;
}

/** One page's session key store, as the browser composes it, over the storage and channels the test's pages share. */
export function createPagePublicationKeyStore(input: PagePublicationKeyStoreInput = {}): TabSharedPublicationKeyStore {
    return new TabSharedPublicationKeyStore({
        durable: input.durable ?? new InMemoryDurablePublicationKeyStore(),
        openPort: input.openPort ?? (() => undefined),
        locks: input.locks,
        timers: input.timers ?? createDefaultTimers(),
        waitMs: TEST_PAGE_WAIT_MS
    });
}
