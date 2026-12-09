import type { ALBrowserLocks } from '../alm/storage/al-browser-locks.ts';
import { Either } from '../resilience/Either.ts';
import type { Timers } from '../resilience/timers.ts';
import type { SigningKeyPair } from './ecdsa-p256-signature.ts';
import type {
    DurablePublicationKeyStore,
    PublicationKeyStore,
    PublicationKeyStoreFailure
} from './publication-key-store.ts';
import { SessionKeyPairChannel } from './session-key-pair-channel.ts';

export namespace TabSharedPublicationKeyStore {
    /** The parts of the Web Locks API a session's pages settle its pair under. */
    export interface Locks {
        /** One page of the session at a time settles on a pair no live page answered. */
        readonly exclusive: ALBrowserLocks;
        /** Whether a page of this origin holds the named lock or waits for it. */
        readHeld(name: string): Promise<boolean>;
        /** Holds the named lock, shared with every other holder, until the answered release runs or the page closes. */
        startSharedHold(name: string): () => void;
    }

    export interface Input {
        /** Keeps the session's pair across reloads; a page whose storage fails still shares the pair over the channel. */
        readonly durable: DurablePublicationKeyStore;
        readonly openPort: SessionKeyPairChannel.OpenPort;
        /**
         * Undefined where the runtime has no Web Locks: pages whose storage works then trust it alone, and pages whose
         * storage fails settle on the lowest key id they offer at once. A refused exclusive request settles the page
         * without the lock, and a refused query reads the mark as not held.
         */
        readonly locks: Locks | undefined;
        readonly timers: Timers;
        /** How long a page waits for the session's other live pages to answer, or to offer a pair at once with it. */
        readonly waitMs: number;
    }
}

type StoredKeyPair = Either<PublicationKeyStoreFailure, SigningKeyPair | null>;

/** The written pair as storage reads it back; a read that finds none is a failure, since the page cannot rely on it. */
type KeptKeyPair = Either<PublicationKeyStoreFailure, SigningKeyPair>;

/**
 * The session's key pair as storage keeps it, or as its live pages of this origin settle it where storage cannot.
 * Where Web Locks exist, the session's pages settle one at a time under the session's settle lock, and a page that
 * signs with a pair storage does not keep holds the session's unstored mark while it lives. A page whose storage
 * works settles on the stored pair unless the mark is held; a marked page, and a page whose storage fails, first asks
 * the live pages. So a page settles on a pair no live page answered only after every page that settled before it had
 * the wait to answer. A runtime without IndexedDB is no page among others: it signs with a pair of its own.
 */
export class TabSharedPublicationKeyStore implements PublicationKeyStore {
    readonly #input: TabSharedPublicationKeyStore.Input;
    #session: Readonly<{ channel: SessionKeyPairChannel; releaseMark: (() => void) | undefined; }> | undefined;
    #warnedSessionId: string | undefined;

    constructor(input: TabSharedPublicationKeyStore.Input) {
        this.#input = input;
    }

    async read(sessionId: string): Promise<SigningKeyPair | null> {
        const settled = this.#getSettled(sessionId);
        if (settled !== undefined) {
            return settled;
        }
        const stored = await this.#input.durable.read(sessionId);
        if (stored.left?.kind === 'storage-unavailable') {
            return null;
        }
        const channel = this.#openChannel(sessionId);
        this.#writeStorageFailureWarning(sessionId, stored.left);
        return await this.#runSettling(sessionId, async () => await this.#settleRead(channel, stored));
    }

    async write(sessionId: string, keyPair: SigningKeyPair): Promise<SigningKeyPair> {
        const settled = this.#getSettled(sessionId);
        if (settled !== undefined) {
            return settled;
        }
        const written = await this.#input.durable.write(sessionId, keyPair);
        if (written.left?.kind === 'storage-unavailable') {
            return keyPair;
        }
        const channel = this.#openChannel(sessionId);
        const kept = written.left === undefined
            ? await this.#readKept(sessionId)
            : Either.ofLeft<PublicationKeyStoreFailure, SigningKeyPair>(written.left);
        this.#writeStorageFailureWarning(sessionId, kept.left);
        return await this.#runSettling(
            sessionId,
            async (locked) => await this.#settleWrite({ channel, keyPair, kept, locked })
        );
    }

    /** The page left the session: it stops answering the session's pages and releases the session's unstored mark. */
    stop(sessionId: string): void {
        if (this.#session?.channel.sessionId === sessionId) {
            this.#session.channel.close();
            this.#session.releaseMark?.();
            this.#session = undefined;
        }
    }

    /** The pair the page settled on while it waited, else the stored pair unless the session is marked. */
    async #settleRead(channel: SessionKeyPairChannel, stored: StoredKeyPair): Promise<SigningKeyPair | null> {
        if (channel.getSettled() === undefined && (stored.left !== undefined || await this.#readMarked(channel))) {
            if (stored.left !== undefined) {
                this.#startUnstoredMark(channel.sessionId);
            }
            await channel.ask();
        }
        const keyPair = channel.getSettled() ?? stored.right;
        return keyPair ? this.#settleMarkingUnstored(channel, keyPair, stored.right?.keyId) : null;
    }

    /** As `#settleRead`, for the page's new pair; without the settle lock, pages offering pairs at once settle alike. */
    async #settleWrite(
        input: Readonly<
            { channel: SessionKeyPairChannel; keyPair: SigningKeyPair; kept: KeptKeyPair; locked: boolean; }
        >
    ): Promise<SigningKeyPair> {
        const { channel, keyPair, kept, locked } = input;
        if (channel.getSettled() === undefined && kept.left !== undefined) {
            this.#startUnstoredMark(channel.sessionId);
            await (locked ? channel.ask() : channel.claim(keyPair));
        }
        else if (channel.getSettled() === undefined && await this.#readMarked(channel)) {
            await channel.ask();
        }
        return this.#settleMarkingUnstored(channel, channel.getSettled() ?? kept.right ?? keyPair, kept.right?.keyId);
    }

    /** Settles on the pair unless the page already settled; a page signing with a pair storage lacks marks the session. */
    #settleMarkingUnstored(
        channel: SessionKeyPairChannel,
        keyPair: SigningKeyPair,
        storedKeyId: string | undefined
    ): SigningKeyPair {
        const settled = channel.settle(keyPair);
        if (settled.keyId !== storedKeyId) {
            this.#startUnstoredMark(channel.sessionId);
        }
        return settled;
    }

    /** Runs the section under the session's settle lock; where the runtime refuses the lock, without it. */
    async #runSettling<Result>(sessionId: string, section: (locked: boolean) => Promise<Result>): Promise<Result> {
        const locks = this.#input.locks;
        if (locks === undefined) {
            return await section(false);
        }
        let entered = false;
        try {
            return await locks.exclusive.request(toSettleLockName(sessionId), { mode: 'exclusive' }, async () => {
                entered = true;
                return await section(true);
            });
        }
        catch (error) {
            if (entered) {
                throw error;
            }
            return await section(false);
        }
    }

    async #readKept(sessionId: string): Promise<KeptKeyPair> {
        const kept = await this.#input.durable.read(sessionId);
        if (kept.left !== undefined) {
            return Either.ofLeft(kept.left);
        }
        return kept.right
            ? Either.ofRight(kept.right)
            : Either.ofLeft({ kind: 'storage-failed', detail: 'the written pair read back as absent' });
    }

    /** A query the runtime refuses reads as unmarked, as in a runtime without Web Locks. */
    async #readMarked(channel: SessionKeyPairChannel): Promise<boolean> {
        try {
            return await this.#input.locks?.readHeld(toUnstoredMarkName(channel.sessionId)) ?? false;
        }
        catch {
            return false;
        }
    }

    #getSettled(sessionId: string): SigningKeyPair | undefined {
        return this.#session?.channel.sessionId === sessionId ? this.#session.channel.getSettled() : undefined;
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
                `Publication key ${failure.kind}; the session's pages share its key over their channel: ${failure.detail}`
            );
        }
    }
}

function toSettleLockName(sessionId: string): string {
    return `rallar:publication-key-settle:${sessionId}`;
}

function toUnstoredMarkName(sessionId: string): string {
    return `rallar:publication-key-unstored:${sessionId}`;
}
