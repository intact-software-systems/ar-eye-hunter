import type { Either } from '../resilience/Either.ts';
import type { Timers } from '../resilience/timers.ts';
import type { SigningKeyPair } from './ecdsa-p256-signature.ts';
import type {
    DurablePublicationKeyStore,
    PublicationKeyStore,
    PublicationKeyStoreFailure
} from './publication-key-store.ts';
import { SessionKeyPairChannel } from './session-key-pair-channel.ts';

export namespace TabSharedPublicationKeyStore {
    /** The part of the Web Locks API the store marks a session's unstored pair with. */
    export interface Locks {
        /** Whether a live page of this origin holds the named lock. */
        readHeld(name: string): Promise<boolean>;
        /** Holds the named lock, shared with every other holder, until the answered release runs or the page closes. */
        startSharedHold(name: string): () => void;
    }

    export interface Input {
        /** Keeps the session's pair across reloads; a page whose storage fails still shares the pair over the channel. */
        readonly durable: DurablePublicationKeyStore;
        readonly openPort: SessionKeyPairChannel.OpenPort;
        /** Undefined where the runtime has no Web Locks: a page whose storage works then trusts it alone. */
        readonly locks: Locks | undefined;
        readonly timers: Timers;
        /** How long a page waits for the session's other live pages to answer, or to offer a pair at once with it. */
        readonly waitMs: number;
    }
}

type StoredKeyPair = Either<PublicationKeyStoreFailure, SigningKeyPair | null>;

/**
 * The session's key pair as storage keeps it, or as its live pages of this origin settle it where storage cannot. A
 * page whose storage works trusts it at once, unless a live page holds the session's unstored mark: a page that signs
 * with a pair storage does not keep holds it, and the page then asks the live pages first. A page whose storage fails
 * marks the session, asks the live pages, and otherwise offers a new pair, on which the offering pages settle alike.
 * A runtime without IndexedDB is no page among others: it signs with a pair of its own.
 */
export class TabSharedPublicationKeyStore implements PublicationKeyStore {
    readonly #input: TabSharedPublicationKeyStore.Input;
    #session: Readonly<{ channel: SessionKeyPairChannel; releaseMark: (() => void) | undefined; }> | undefined;
    #warnedSessionId: string | undefined;

    constructor(input: TabSharedPublicationKeyStore.Input) {
        this.#input = input;
    }

    async read(sessionId: string): Promise<SigningKeyPair | null> {
        const channel = this.#openChannel(sessionId);
        const settled = channel.readSettled();
        if (settled !== undefined) {
            return settled;
        }
        const stored = await this.#input.durable.read(sessionId);
        if (stored.left?.kind === 'storage-unavailable') {
            return null;
        }
        if (stored.left === undefined && !await this.#readUnstoredMarked(sessionId)) {
            return stored.right ? channel.settle(stored.right) : null;
        }
        return await this.#askLivePages(channel, stored);
    }

    async write(sessionId: string, keyPair: SigningKeyPair): Promise<SigningKeyPair> {
        const channel = this.#openChannel(sessionId);
        const settled = channel.readSettled();
        if (settled !== undefined) {
            return settled;
        }
        const written = await this.#input.durable.write(sessionId, keyPair);
        if (written.left?.kind === 'storage-unavailable') {
            return keyPair;
        }
        const kept = written.left === undefined ? await this.#input.durable.read(sessionId) : undefined;
        if (kept?.right) {
            return channel.settle(kept.right);
        }
        this.#writeStorageFailureWarning(sessionId, written.left ?? kept?.left);
        this.#startUnstoredMark(sessionId);
        return await channel.claim(keyPair);
    }

    /** A pair a live page answers, which storage may not keep; else the stored pair, or null when storage has none. */
    async #askLivePages(channel: SessionKeyPairChannel, stored: StoredKeyPair): Promise<SigningKeyPair | null> {
        this.#writeStorageFailureWarning(channel.sessionId, stored.left);
        if (stored.left !== undefined) {
            this.#startUnstoredMark(channel.sessionId);
        }
        const answered = await channel.ask();
        if (answered !== undefined && answered.keyId !== stored.right?.keyId) {
            this.#startUnstoredMark(channel.sessionId);
        }
        return answered ?? (stored.right ? channel.settle(stored.right) : null);
    }

    async #readUnstoredMarked(sessionId: string): Promise<boolean> {
        return await this.#input.locks?.readHeld(toUnstoredMarkName(sessionId)) ?? false;
    }

    /** Held while the page stays in the session, so a page whose storage works asks before it trusts storage. */
    #startUnstoredMark(sessionId: string): void {
        if (this.#session?.channel.sessionId === sessionId && this.#session.releaseMark === undefined) {
            this.#session = {
                channel: this.#session.channel,
                releaseMark: this.#input.locks?.startSharedHold(toUnstoredMarkName(sessionId))
            };
        }
    }

    /** The channel of the session the page reads, which replaces the channel and mark of a session the page left. */
    #openChannel(sessionId: string): SessionKeyPairChannel {
        if (this.#session?.channel.sessionId !== sessionId) {
            this.#session?.channel.close();
            this.#session?.releaseMark?.();
            const { openPort, timers, waitMs } = this.#input;
            this.#session = {
                channel: new SessionKeyPairChannel({ sessionId, openPort, timers, waitMs }),
                releaseMark: undefined
            };
        }
        return this.#session.channel;
    }

    /** Once per session the page reads: a failed read is usually followed by a failed write. */
    #writeStorageFailureWarning(sessionId: string, failure: PublicationKeyStoreFailure | undefined): void {
        if (failure !== undefined && this.#warnedSessionId !== sessionId) {
            this.#warnedSessionId = sessionId;
            console.warn(
                `Publication key ${failure.kind}: ${failure.detail}; the session's pages share its key over their channel.`
            );
        }
    }
}

function toUnstoredMarkName(sessionId: string): string {
    return `rallar:publication-key-unstored:${sessionId}`;
}
