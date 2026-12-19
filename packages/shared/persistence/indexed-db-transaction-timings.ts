import { retainNewest } from '../cache/retain-newest.ts';

export namespace IndexedDbTransactionTimings {
    export interface Input {
        readonly nowMs: () => number;
        /** The most recent transactions kept; a window that began before the oldest of them is truncated. */
        readonly capacity: number;
    }

    /** The members of a transaction the recorder reads: what it is over, and the events that answer and end it. */
    export interface Transaction {
        readonly objectStoreNames: Iterable<string>;
        readonly mode: IDBTransactionMode;
        addEventListener(
            type: 'success' | 'error' | 'complete' | 'abort',
            listener: () => void,
            options: AddEventListenerOptions
        ): void;
    }

    /** The database member the recorder wraps: where every transaction it times is created. */
    export interface Database<TTransaction extends Transaction> {
        transaction(
            storeNames: string | string[],
            mode?: IDBTransactionMode,
            options?: IDBTransactionOptions
        ): TTransaction;
    }

    /** What a transaction is over: its stores, sorted, and its mode. Never a key or a value. */
    export interface Scope {
        readonly storeNames: readonly string[];
        readonly mode: IDBTransactionMode;
    }

    /** Where a window starts: the next transaction's sequence, and the scopes of those still open then. */
    export interface Mark {
        readonly sequence: number;
        readonly openAtStart: readonly Scope[];
    }

    /** The transactions of one scope in a window. */
    export interface ScopeWindow extends Scope {
        /** Transactions created inside the window. */
        readonly transactionCount: number;
        /** Creation to first answered request, summed: a transaction queued behind another's lock waits here. */
        readonly waitDurationMs: number;
        readonly maxWaitDurationMs: number;
        /** First answered request to complete or abort (or to the window's end while still open), summed. */
        readonly runDurationMs: number;
        /** Transactions of this scope already open when the window started. */
        readonly openAtStartCount: number;
    }

    export interface Window {
        /** The window began before the oldest transaction still kept, so its counts are a lower bound. */
        readonly truncated: boolean;
        /** One entry a scope that created or held a transaction in the window, in order of first appearance. */
        readonly scopes: readonly ScopeWindow[];
    }
}

interface IndexedDbTransactionTiming {
    readonly sequence: number;
    readonly scope: IndexedDbTransactionTimings.Scope;
    readonly createdAtMs: number;
    answeredAtMs: number | undefined;
    endedAtMs: number | undefined;
}

/**
 * Times every transaction an observed database creates, from its creation to its first answered request (its wait)
 * and on to its end (its run), so a slow step can say whether it waited behind other transactions on the same
 * database or spent its own round trips. It attaches listeners only: each transaction is returned as created.
 */
export class IndexedDbTransactionTimings {
    readonly #input: IndexedDbTransactionTimings.Input;
    readonly #observed = new WeakSet<object>();
    readonly #open = new Set<IndexedDbTransactionTiming>();
    /** Oldest first; trimmed to `capacity` once it holds twice that, so each transaction costs a constant share. */
    #recent: IndexedDbTransactionTiming[] = [];
    #nextSequence = 0;

    constructor(input: IndexedDbTransactionTimings.Input) {
        if (!Number.isSafeInteger(input.capacity) || input.capacity < 1) {
            throw new Error('capacity must be a positive safe integer');
        }
        this.#input = input;
    }

    /** Times every transaction `db` creates from now on; observing a database twice times it once. */
    observe<TTransaction extends IndexedDbTransactionTimings.Transaction>(
        db: IndexedDbTransactionTimings.Database<TTransaction>
    ): void {
        if (this.#observed.has(db)) {
            return;
        }
        this.#observed.add(db);
        const createTransaction = db.transaction;
        db.transaction = (storeNames, mode, options) => {
            const transaction = createTransaction.call(db, storeNames, mode, options);
            this.#record(transaction);
            return transaction;
        };
    }

    mark(): IndexedDbTransactionTimings.Mark {
        return {
            sequence: this.#nextSequence,
            openAtStart: [...this.#open].map((timing) => timing.scope)
        };
    }

    /** The transactions created since `mark`, by scope, with those its scopes already held open. */
    summarize(mark: IndexedDbTransactionTimings.Mark): IndexedDbTransactionTimings.Window {
        const nowMs = this.#input.nowMs();
        const scopes = new Map<string, MutableScopeWindow>();
        for (const scope of mark.openAtStart) {
            readScopeWindow(scopes, scope).openAtStartCount += 1;
        }
        for (const timing of this.#recent) {
            if (timing.sequence >= mark.sequence) {
                addToScopeWindow(readScopeWindow(scopes, timing.scope), timing, nowMs);
            }
        }
        return {
            truncated: (this.#recent[0]?.sequence ?? this.#nextSequence) > mark.sequence,
            scopes: [...scopes.values()]
        };
    }

    #record(transaction: IndexedDbTransactionTimings.Transaction): void {
        const timing: IndexedDbTransactionTiming = {
            sequence: this.#nextSequence,
            scope: { storeNames: [...transaction.objectStoreNames].sort(), mode: transaction.mode },
            createdAtMs: this.#input.nowMs(),
            answeredAtMs: undefined,
            endedAtMs: undefined
        };
        this.#nextSequence += 1;
        this.#open.add(timing);
        this.#recent.push(timing);
        if (this.#recent.length >= 2 * this.#input.capacity) {
            this.#recent = [...retainNewest(this.#recent, this.#input.capacity).retained];
        }
        // A request's success and error events travel through its transaction, so a capturing listener sees each.
        const answered = (): void => {
            timing.answeredAtMs ??= this.#input.nowMs();
        };
        const ended = (): void => {
            timing.endedAtMs ??= this.#input.nowMs();
            this.#open.delete(timing);
        };
        transaction.addEventListener('success', answered, { capture: true, once: true });
        transaction.addEventListener('error', answered, { capture: true, once: true });
        transaction.addEventListener('complete', ended, { once: true });
        transaction.addEventListener('abort', ended, { once: true });
    }
}

interface MutableScopeWindow {
    readonly storeNames: readonly string[];
    readonly mode: IDBTransactionMode;
    transactionCount: number;
    waitDurationMs: number;
    maxWaitDurationMs: number;
    runDurationMs: number;
    openAtStartCount: number;
}

function readScopeWindow(
    scopes: Map<string, MutableScopeWindow>,
    scope: IndexedDbTransactionTimings.Scope
): MutableScopeWindow {
    const key = JSON.stringify([scope.mode, scope.storeNames]);
    let window = scopes.get(key);
    if (window === undefined) {
        window = {
            storeNames: scope.storeNames,
            mode: scope.mode,
            transactionCount: 0,
            waitDurationMs: 0,
            maxWaitDurationMs: 0,
            runDurationMs: 0,
            openAtStartCount: 0
        };
        scopes.set(key, window);
    }
    return window;
}

/** A transaction not yet answered has waited until its end, or until now while it is still open. */
function addToScopeWindow(window: MutableScopeWindow, timing: IndexedDbTransactionTiming, nowMs: number): void {
    const answeredAtMs = timing.answeredAtMs ?? timing.endedAtMs ?? nowMs;
    const waitDurationMs = Math.max(0, answeredAtMs - timing.createdAtMs);
    window.transactionCount += 1;
    window.waitDurationMs += waitDurationMs;
    window.maxWaitDurationMs = Math.max(window.maxWaitDurationMs, waitDurationMs);
    window.runDurationMs += Math.max(0, (timing.endedAtMs ?? nowMs) - answeredAtMs);
}
