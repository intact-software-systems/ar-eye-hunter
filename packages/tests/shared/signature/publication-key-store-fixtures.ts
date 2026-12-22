import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import type { SigningKeyPair } from '@shared/signature/ecdsa-p256-signature.ts';
import type {
    DurablePublicationKeyStore,
    PublicationKeyStoreFailure
} from '@shared/signature/publication-key-store.ts';
import type { SessionKeyPairChannel } from '@shared/signature/session-key-pair-channel.ts';
import { TabSharedPublicationKeyStore } from '@shared/signature/tab-shared-publication-key-store.ts';

import { createInMemoryALBrowserLocks } from '../alm/storage/in-memory-al-browser-locks.ts';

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

/** The browser's storage as one page sees it: each of the page's reads answers `delayMs` later on the clock. */
export function delayReads(durable: DurablePublicationKeyStore, delayMs: number): DurablePublicationKeyStore {
    return {
        read: async (sessionId) => {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            return await durable.read(sessionId);
        },
        write: async (sessionId, keyPair) => await durable.write(sessionId, keyPair)
    };
}

/** The browser's storage as one page sees it: each of the page's writes lands `delayMs` later on the clock. */
export function delayWrites(durable: DurablePublicationKeyStore, delayMs: number): DurablePublicationKeyStore {
    return {
        read: async (sessionId) => await durable.read(sessionId),
        write: async (sessionId, keyPair) => {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            return await durable.write(sessionId, keyPair);
        }
    };
}

/** A browser's Web Locks in memory: exclusive locks that queue, and the shared holds of the test's pages, by name. */
export class InMemoryPublicationKeyLocks implements TabSharedPublicationKeyStore.Locks {
    readonly exclusive = createInMemoryALBrowserLocks().locks;
    readonly #holds = new Map<string, number>();

    async readHeld(name: string): Promise<boolean> {
        return (this.#holds.get(name) ?? 0) > 0;
    }

    startSharedHold(name: string): () => Promise<void> {
        this.#holds.set(name, (this.#holds.get(name) ?? 0) + 1);
        let held = true;
        return async () => {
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
    readonly waitMs?: number;
}

/** One page's session key store, as the browser composes it, over the storage and channels the test's pages share. */
export function createPagePublicationKeyStore(input: PagePublicationKeyStoreInput = {}): TabSharedPublicationKeyStore {
    return new TabSharedPublicationKeyStore({
        durable: input.durable ?? new InMemoryDurablePublicationKeyStore(),
        openPort: input.openPort ?? (() => undefined),
        locks: input.locks,
        timers: input.timers ?? createDefaultTimers(),
        waitMs: input.waitMs ?? TEST_PAGE_WAIT_MS
    });
}

/** One page's `BroadcastChannel`: refuses a post once closed, and delivers to the browser's other open ports by name. */
class BrowserPagePort implements SessionKeyPairChannel.Port {
    onmessage: ((event: MessageEvent) => void) | null = null;
    readonly name: string;
    readonly #ports: Set<BrowserPagePort>;
    readonly #latencyMs: number | undefined;

    constructor(name: string, ports: Set<BrowserPagePort>, latencyMs: number | undefined) {
        this.name = name;
        this.#ports = ports;
        this.#latencyMs = latencyMs;
        ports.add(this);
    }

    postMessage(message: SessionKeyPairChannel.Message): void {
        if (!this.#ports.has(this)) {
            throw new DOMException('BroadcastChannel is closed.', 'InvalidStateError');
        }
        for (const port of this.#ports) {
            if (port !== this && port.name === this.name) {
                this.#deliver(() => port.#receive(message));
            }
        }
    }

    close(): void {
        this.#ports.delete(this);
    }

    #deliver(deliver: () => void): void {
        if (this.#latencyMs === undefined) {
            queueMicrotask(deliver);
        }
        else {
            setTimeout(deliver, this.#latencyMs);
        }
    }

    #receive(message: SessionKeyPairChannel.Message): void {
        if (this.#ports.has(this)) {
            this.onmessage?.({ data: structuredClone(message) } as MessageEvent);
        }
    }
}

export interface BrowserPagesInput {
    /** Delivers each post this long after it is sent, on the clock; absent, on the next microtask. */
    readonly latencyMs?: number;
    /** False for a browser without Web Locks. */
    readonly locks?: boolean;
    readonly waitMs?: number;
}

/**
 * The pages of one browser profile: each its own store, all on the browser's channels and Web Locks. A channel refuses
 * a post once closed, as the browser's `BroadcastChannel` does, and a page that closes closes its channels and ends its
 * shared holds.
 */
export class BrowserPages {
    readonly locks: InMemoryPublicationKeyLocks | undefined;
    readonly #input: BrowserPagesInput;
    readonly #ports = new Set<BrowserPagePort>();
    readonly #closes: (() => void)[][] = [];

    constructor(input: BrowserPagesInput = {}) {
        this.#input = input;
        this.locks = input.locks === false ? undefined : new InMemoryPublicationKeyLocks();
    }

    openPage(durable: DurablePublicationKeyStore): TabSharedPublicationKeyStore {
        const closes: (() => void)[] = [];
        this.#closes.push(closes);
        return createPagePublicationKeyStore({
            durable,
            openPort: (name) => {
                const port = new BrowserPagePort(name, this.#ports, this.#input.latencyMs);
                closes.push(() => port.close());
                return port;
            },
            locks: this.locks === undefined ? undefined : this.#readPageLocks(this.locks, closes),
            waitMs: this.#input.waitMs
        });
    }

    closePage(index: number): void {
        for (const close of this.#closes[index] ?? []) {
            close();
        }
    }

    /** The name of every channel open now, once per name. */
    readOpenChannelNames(): readonly string[] {
        return [...new Set([...this.#ports].map((port) => port.name))];
    }

    #readPageLocks(locks: InMemoryPublicationKeyLocks, closes: (() => void)[]): TabSharedPublicationKeyStore.Locks {
        return {
            exclusive: locks.exclusive,
            readHeld: async (name) => await locks.readHeld(name),
            startSharedHold: (name) => {
                const release = locks.startSharedHold(name);
                closes.push(release);
                return release;
            }
        };
    }
}
