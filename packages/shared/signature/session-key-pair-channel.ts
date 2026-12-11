import type { Timers } from '../resilience/timers.ts';
import { scheduleAtDeadline } from '../resilience/timing/schedule-at-deadline.ts';
import { decodeSigningKeyPair } from './decode-signing-key-pair.ts';
import type { SigningKeyPair } from './ecdsa-p256-signature.ts';

/** Bump whenever a message's shape changes: a page ignores every message of another version. */
const SESSION_KEY_PAIR_CHANNEL_VERSION = 1;

export namespace SessionKeyPairChannel {
    /**
     * `request`: which pair does the session sign with? `claim`: a page offers a pair no storage kept. `pair`: the
     * session's pair, final for the page that sends it, which a settled page also answers a request or claim with.
     */
    export type Body =
        | Readonly<{ kind: 'request'; }>
        | Readonly<{ kind: 'claim' | 'pair'; keyPair: SigningKeyPair; }>;

    export type Message = Readonly<{ version: typeof SESSION_KEY_PAIR_CHANNEL_VERSION; sessionId: string; }> & Body;

    /** The part of `BroadcastChannel` the channel uses. */
    export interface Port {
        onmessage: ((event: MessageEvent) => void) | null;
        postMessage(message: Message): void;
        close(): void;
    }

    /** Undefined, or a throw, where the runtime has no usable `BroadcastChannel`: the page then reaches no other page. */
    export type OpenPort = (name: string) => Port | undefined;

    export interface Input {
        readonly sessionId: string;
        readonly openPort: OpenPort;
        readonly timers: Timers;
        /** How long a page waits for the session's other pages to answer, or to offer a pair at once with it. */
        readonly waitMs: number;
        /** The page settled on a pair another page announced, whether or not the page was settling then. */
        readonly onAdopt: (keyPair: SigningKeyPair) => void;
    }
}

/**
 * One page's part in settling its session's key pair with the session's other live pages of this origin. A page
 * settles once and never changes its pair: on the pair another page answers or announces, on the pair its storage
 * holds, or, when pages offer new pairs at once, on the lowest key id among the offers it saw.
 */
export class SessionKeyPairChannel {
    readonly sessionId: string;
    readonly #input: SessionKeyPairChannel.Input;
    readonly #port: SessionKeyPairChannel.Port | undefined;
    readonly #claims: SigningKeyPair[] = [];
    readonly #wakes = new Set<() => void>();
    #settled: SigningKeyPair | undefined;
    /** Set once the page left the session, or once its port refused a post. */
    #closed = false;

    constructor(input: SessionKeyPairChannel.Input) {
        this.sessionId = input.sessionId;
        this.#input = input;
        this.#port = openSessionPort(input);
        if (this.#port !== undefined) {
            this.#port.onmessage = (event) => this.#receive(decodeSessionKeyPairMessage(event.data, this.sessionId));
        }
    }

    getSettled(): SigningKeyPair | undefined {
        return this.#settled;
    }

    /** The session's pair as another live page answers it within the wait; undefined when none does. */
    async ask(): Promise<SigningKeyPair | undefined> {
        if (this.#settled === undefined && this.#post({ kind: 'request' })) {
            await this.#waitForSettled();
        }
        return this.#settled;
    }

    /** Offers a pair no storage kept, and answers the session's pair once every page offering one at once had its say. */
    async claim(keyPair: SigningKeyPair): Promise<SigningKeyPair> {
        if (this.#settled !== undefined || !this.#post({ kind: 'claim', keyPair })) {
            return this.settle(keyPair);
        }
        this.#claims.push(keyPair);
        await this.#waitForSettled();
        return this.settle(resolveFirstClaim(this.#claims));
    }

    /** Settles on the pair unless the page already settled, announces it to the other pages, and answers the page's. */
    settle(keyPair: SigningKeyPair): SigningKeyPair {
        if (this.#settled === undefined) {
            this.#adopt(keyPair);
            this.#post({ kind: 'pair', keyPair });
        }
        return this.#settled ?? keyPair;
    }

    /** A read still settling ends without the other pages: a closed `BroadcastChannel` throws on a post. */
    close(): void {
        this.#closed = true;
        this.#port?.close();
        this.#wakeWaiters();
    }

    #receive(message: SessionKeyPairChannel.Body | undefined): void {
        if (message !== undefined && message.kind !== 'pair' && this.#settled !== undefined) {
            this.#post({ kind: 'pair', keyPair: this.#settled });
        }
        else if (message?.kind === 'claim' && this.#settled === undefined) {
            this.#claims.push(message.keyPair);
        }
        else if (message?.kind === 'pair' && this.#settled === undefined) {
            this.#adopt(message.keyPair);
            this.#input.onAdopt(message.keyPair);
        }
    }

    #adopt(keyPair: SigningKeyPair): void {
        this.#settled = keyPair;
        this.#wakeWaiters();
    }

    #wakeWaiters(): void {
        for (const wake of this.#wakes) {
            wake();
        }
    }

    /**
     * Whether the other pages can hear the body: false without a port, once the page left the session, and from a post
     * the port refuses on, such as a `DataCloneError` for a key the browser cannot clone.
     */
    #post(body: SessionKeyPairChannel.Body): boolean {
        if (this.#port === undefined || this.#closed) {
            return false;
        }
        try {
            this.#port.postMessage({ version: SESSION_KEY_PAIR_CHANNEL_VERSION, sessionId: this.sessionId, ...body });
            return true;
        }
        catch (error) {
            console.warn(`Publication key channel refused a post; the page reaches no other page: ${String(error)}`);
            this.close();
            return false;
        }
    }

    /** Until the page settles or the wait ends, whichever comes first. */
    #waitForSettled(): Promise<void> {
        const { timers, waitMs } = this.#input;
        return new Promise((resolve) => {
            let cancel = (): void => {};
            const wake = (): void => {
                cancel();
                this.#wakes.delete(wake);
                resolve();
            };
            this.#wakes.add(wake);
            cancel = scheduleAtDeadline(timers, timers.nowMs() + waitMs, wake);
        });
    }
}

function openSessionPort(input: SessionKeyPairChannel.Input): SessionKeyPairChannel.Port | undefined {
    try {
        return input.openPort(`rallar-publication-key:${input.sessionId}`);
    }
    catch (error) {
        console.warn(`Publication key channel could not open; the page reaches no other page: ${String(error)}`);
        return undefined;
    }
}

/** Pages that offer pairs at once settle on one of them alike: the lowest key id. */
function resolveFirstClaim(claims: readonly SigningKeyPair[]): SigningKeyPair {
    return claims.reduce((first, claim) => claim.keyId < first.keyId ? claim : first);
}

function decodeSessionKeyPairMessage(value: unknown, sessionId: string): SessionKeyPairChannel.Body | undefined {
    if (typeof value !== 'object' || value === null) {
        return undefined;
    }
    const message = value as Partial<Readonly<{ version: number; sessionId: string; kind: string; keyPair: object; }>>;
    if (message.version !== SESSION_KEY_PAIR_CHANNEL_VERSION || message.sessionId !== sessionId) {
        return undefined;
    }
    if (message.kind === 'request') {
        return { kind: 'request' };
    }
    const keyPair = decodeSigningKeyPair(message.keyPair);
    return (message.kind === 'claim' || message.kind === 'pair') && keyPair !== undefined
        ? { kind: message.kind, keyPair }
        : undefined;
}
