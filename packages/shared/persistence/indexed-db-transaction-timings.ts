export namespace IndexedDbTransactionTimings {
    export interface Input {
        /** The recorder's own clock; it must not step backwards, as `performance.now()` never does. */
        readonly nowMs: () => number;
        /** The most recent transactions kept; a window that began before the oldest of them is truncated. */
        readonly capacity: number;
        /** The page's main-thread delay on the recorder's clock, stated beside each window's transactions. */
        readonly mainThreadDelay: MainThreadDelay | undefined;
    }

    export interface MainThreadDelay {
        /** How long the main thread was held inside `[startMs, endMs]`; undefined where it cannot say. */
        summarizeDurationMs(startMs: number, endMs: number): number | undefined;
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

    /** A recorder and the owner whose database it is to observe, as a connection receives them. */
    export interface Observation {
        readonly timings: IndexedDbTransactionTimings;
        /** A short label of the database's user, such as `outbound`: never a key, a namespace or an id. */
        readonly owner: string;
    }

    /** What a transaction is over: its owner, its stores, sorted, and its mode. Never a key or a value. */
    export interface Scope {
        readonly owner: string;
        readonly storeNames: readonly string[];
        readonly mode: IDBTransactionMode;
    }

    /**
     * A window's start and end on the caller's clock, with that clock read now: the recorder moves the interval onto
     * its own clock by the two readings' difference, so the window is stated in the caller's time.
     */
    export interface Interval {
        readonly startMs: number;
        readonly endMs: number;
        readonly clockNowMs: number;
    }

    /** The transactions of one scope in a window. */
    export interface ScopeWindow extends Scope {
        /** Transactions created inside the window, each timed whole: past the window's end, to its own end or now. */
        readonly transactionCount: number;
        /** Requests those transactions answered, errors included: each one a round trip to the database. */
        readonly answeredRequestCount: number;
        /** Creation to first answered request, summed: a transaction queued behind another's lock waits here. */
        readonly waitDurationMs: number;
        readonly maxWaitDurationMs: number;
        /** First answered request to complete or abort (or to now while still open), summed. */
        readonly runDurationMs: number;
        /** Transactions of this scope already open when the window started. */
        readonly openAtStartCount: number;
        /** How long those had been open at the window's start, summed: an old one may hold a lock the window waits on. */
        readonly openAtStartAgeDurationMs: number;
        readonly maxOpenAtStartAgeDurationMs: number;
        /** The part of the window those stayed open for, from its start to their end or its end, summed. */
        readonly openAtStartRunDurationMs: number;
    }

    export interface Window {
        /** The window began before the oldest transaction still kept, so its counts are a lower bound. */
        readonly truncated: boolean;
        /** One entry a scope that created or held a transaction in the window, in order of first creation. */
        readonly scopes: readonly ScopeWindow[];
        /**
         * How long the main thread was held inside the window: a wait or a phase it covers waited for the main thread,
         * not for IndexedDB. Undefined where no delay is sampled, or the samples do not reach back to the start.
         */
        readonly mainThreadDelayDurationMs: number | undefined;
    }
}

interface IndexedDbTransactionTiming {
    readonly sequence: number;
    readonly scope: IndexedDbTransactionTimings.Scope;
    readonly createdAtMs: number;
    answeredAtMs: number | undefined;
    answeredRequestCount: number;
    endedAtMs: number | undefined;
}

/** A window's bounds and the summary's reading, all on the recorder's clock. */
interface IndexedDbTransactionWindowBounds {
    readonly startMs: number;
    readonly endMs: number;
    readonly nowMs: number;
}

/**
 * Times every transaction an observed database creates, from its creation to its first answered request (its wait)
 * and on to its end (its run), so a slow step can say whether it waited behind other transactions on the same
 * database or spent its own round trips. It attaches listeners only: each transaction is returned as created, and a
 * transaction it fails to time is returned untimed.
 */
export class IndexedDbTransactionTimings {
    readonly #input: IndexedDbTransactionTimings.Input;
    readonly #observed = new WeakSet<object>();
    readonly #open = new Set<IndexedDbTransactionTiming>();
    /** By creation, oldest first; trimmed to `capacity` once it holds twice that, so each costs a constant share. */
    readonly #created: IndexedDbTransactionTiming[] = [];
    /** By end, oldest first, trimmed the same way: where a window finds those that were open at its start. */
    readonly #ended: IndexedDbTransactionTiming[] = [];
    #createdTrimmed = false;
    #endedTrimmed = false;
    #nextSequence = 0;

    constructor(input: IndexedDbTransactionTimings.Input) {
        if (!Number.isSafeInteger(input.capacity) || input.capacity < 1) {
            throw new Error('capacity must be a positive safe integer');
        }
        this.#input = input;
    }

    /** Times every transaction `db` creates from now on as `owner`'s; observing a database twice times it once. */
    observe<TTransaction extends IndexedDbTransactionTimings.Transaction>(
        db: IndexedDbTransactionTimings.Database<TTransaction>,
        owner: string
    ): void {
        if (this.#observed.has(db)) {
            return;
        }
        this.#observed.add(db);
        const createTransaction = db.transaction;
        db.transaction = (storeNames, mode, options) => {
            const transaction = createTransaction.call(db, storeNames, mode, options);
            try {
                this.#record(transaction, owner);
            }
            catch {
                // A timing must never fail the transaction its caller asked for: this one goes untimed.
            }
            return transaction;
        };
    }

    /**
     * The transactions that overlapped `interval`, by scope: those created inside it, and those already open at its
     * start. It reads only the transactions created or ended since the start, and those still open.
     */
    summarize(interval: IndexedDbTransactionTimings.Interval): IndexedDbTransactionTimings.Window {
        const nowMs = this.#input.nowMs();
        const offsetMs = nowMs - interval.clockNowMs;
        const bounds = { startMs: interval.startMs + offsetMs, endMs: interval.endMs + offsetMs, nowMs };
        const scopes = new Map<string, MutableScopeWindow>();
        for (const timing of this.#readOpenAtStart(bounds.startMs)) {
            addOpenAtStart(resolveScopeWindow(scopes, timing.scope), timing, bounds);
        }
        const firstInside = findFirstIndex(this.#created, (timing) => timing.createdAtMs >= bounds.startMs);
        for (let index = firstInside; index < this.#created.length; index += 1) {
            const timing = this.#created[index]!;
            if (timing.createdAtMs > bounds.endMs) {
                break;
            }
            addCreatedInside(resolveScopeWindow(scopes, timing.scope), timing, nowMs);
        }
        return {
            truncated: this.#isTruncated(bounds.startMs),
            scopes: [...scopes.values()],
            mainThreadDelayDurationMs: this.#input.mainThreadDelay?.summarizeDurationMs(bounds.startMs, bounds.endMs)
        };
    }

    /** Created before `startMs` and not ended by then: those ended since, and those still open, by creation. */
    #readOpenAtStart(startMs: number): IndexedDbTransactionTiming[] {
        const firstEnded = findFirstIndex(this.#ended, (timing) => timing.endedAtMs! > startMs);
        return [...this.#ended.slice(firstEnded), ...this.#open]
            .filter((timing) => timing.createdAtMs < startMs)
            .sort((left, right) => left.sequence - right.sequence);
    }

    /** A dropped transaction may have been created inside the window, or have ended after its start. */
    #isTruncated(startMs: number): boolean {
        return (this.#createdTrimmed && this.#created[0]!.createdAtMs >= startMs) ||
            (this.#endedTrimmed && this.#ended[0]!.endedAtMs! > startMs);
    }

    #record(transaction: IndexedDbTransactionTimings.Transaction, owner: string): void {
        const timing: IndexedDbTransactionTiming = {
            sequence: this.#nextSequence,
            scope: { owner, storeNames: [...transaction.objectStoreNames].sort(), mode: transaction.mode },
            createdAtMs: this.#input.nowMs(),
            answeredAtMs: undefined,
            answeredRequestCount: 0,
            endedAtMs: undefined
        };
        this.#nextSequence += 1;
        this.#open.add(timing);
        this.#created.push(timing);
        this.#createdTrimmed = this.#trim(this.#created) || this.#createdTrimmed;
        // A request's success and error events travel through its transaction, so a capturing listener sees each.
        const answered = (): void => {
            timing.answeredAtMs ??= this.#input.nowMs();
            timing.answeredRequestCount += 1;
        };
        const ended = (): void => {
            timing.endedAtMs ??= this.#input.nowMs();
            this.#open.delete(timing);
            this.#ended.push(timing);
            this.#endedTrimmed = this.#trim(this.#ended) || this.#endedTrimmed;
        };
        transaction.addEventListener('success', answered, { capture: true });
        transaction.addEventListener('error', answered, { capture: true });
        transaction.addEventListener('complete', ended, { once: true });
        transaction.addEventListener('abort', ended, { once: true });
    }

    /** Drops all but the newest `capacity` once `timings` holds twice that; true when it dropped any. */
    #trim(timings: IndexedDbTransactionTiming[]): boolean {
        if (timings.length < 2 * this.#input.capacity) {
            return false;
        }
        timings.splice(0, timings.length - this.#input.capacity);
        return true;
    }
}

interface MutableScopeWindow {
    readonly owner: string;
    readonly storeNames: readonly string[];
    readonly mode: IDBTransactionMode;
    transactionCount: number;
    answeredRequestCount: number;
    waitDurationMs: number;
    maxWaitDurationMs: number;
    runDurationMs: number;
    openAtStartCount: number;
    openAtStartAgeDurationMs: number;
    maxOpenAtStartAgeDurationMs: number;
    openAtStartRunDurationMs: number;
}

/** The first index whose timing satisfies `isAtOrAfter`, which holds for a suffix of `timings`; their length if none. */
function findFirstIndex(
    timings: readonly IndexedDbTransactionTiming[],
    isAtOrAfter: (timing: IndexedDbTransactionTiming) => boolean
): number {
    let low = 0;
    let high = timings.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (isAtOrAfter(timings[middle]!)) {
            high = middle;
        }
        else {
            low = middle + 1;
        }
    }
    return low;
}

function resolveScopeWindow(
    scopes: Map<string, MutableScopeWindow>,
    scope: IndexedDbTransactionTimings.Scope
): MutableScopeWindow {
    const key = JSON.stringify([scope.owner, scope.mode, scope.storeNames]);
    let window = scopes.get(key);
    if (window === undefined) {
        window = {
            ...scope,
            transactionCount: 0,
            answeredRequestCount: 0,
            waitDurationMs: 0,
            maxWaitDurationMs: 0,
            runDurationMs: 0,
            openAtStartCount: 0,
            openAtStartAgeDurationMs: 0,
            maxOpenAtStartAgeDurationMs: 0,
            openAtStartRunDurationMs: 0
        };
        scopes.set(key, window);
    }
    return window;
}

/** A transaction not yet answered has waited until its end, or until now while it is still open. */
function addCreatedInside(window: MutableScopeWindow, timing: IndexedDbTransactionTiming, nowMs: number): void {
    const answeredAtMs = timing.answeredAtMs ?? timing.endedAtMs ?? nowMs;
    const waitDurationMs = Math.max(0, answeredAtMs - timing.createdAtMs);
    window.transactionCount += 1;
    window.answeredRequestCount += timing.answeredRequestCount;
    window.waitDurationMs += waitDurationMs;
    window.maxWaitDurationMs = Math.max(window.maxWaitDurationMs, waitDurationMs);
    window.runDurationMs += Math.max(0, (timing.endedAtMs ?? nowMs) - answeredAtMs);
}

function addOpenAtStart(
    window: MutableScopeWindow,
    timing: IndexedDbTransactionTiming,
    bounds: IndexedDbTransactionWindowBounds
): void {
    const ageDurationMs = bounds.startMs - timing.createdAtMs;
    const heldUntilMs = Math.min(timing.endedAtMs ?? bounds.nowMs, bounds.endMs);
    window.openAtStartCount += 1;
    window.openAtStartAgeDurationMs += ageDurationMs;
    window.maxOpenAtStartAgeDurationMs = Math.max(window.maxOpenAtStartAgeDurationMs, ageDurationMs);
    window.openAtStartRunDurationMs += Math.max(0, heldUntilMs - bounds.startMs);
}
