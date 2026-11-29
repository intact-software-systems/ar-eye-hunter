/**
 * Measurement build only (plan P4): every IndexedDB transaction an AL admission backend's connection creates (its
 * state store and its work queue), timed from its creation to its first request's answer and to its end, so a slow
 * admission can say whether its time went to its own round trips or to waiting behind other transactions on the
 * same database: the inbound and outbound lanes of a page share one database and its stores.
 */
export type IndexedDbTransactionLane = 'outbound' | 'inbound' | 'other';

const INDEXED_DB_TRANSACTION_LANES: readonly IndexedDbTransactionLane[] = ['outbound', 'inbound', 'other'];

/** The most recent transactions kept; a window that started before the oldest of them says it is truncated. */
const INDEXED_DB_TRANSACTION_TIMING_CAPACITY = 4096;

interface IndexedDbTransactionTiming {
    readonly seq: number;
    readonly lane: IndexedDbTransactionLane;
    readonly readwrite: boolean;
    readonly createdAtMs: number;
    firstRequestAtMs: number | undefined;
    endedAtMs: number | undefined;
    requestCount: number;
}

/** Where a window starts: the next transaction's sequence, and how many were still open then. */
export interface IndexedDbTransactionMark {
    readonly seq: number;
    readonly openAtStart: number;
    readonly openReadwriteAtStart: number;
}

export interface IndexedDbTransactionLaneWindow {
    readonly txCount: number;
    readonly readwriteTxCount: number;
    /** Requests answered (success or error) inside those transactions. */
    readonly requestCount: number;
    /** Creation to first answered request, summed: a transaction queued behind another's lock waits here. */
    readonly queuedMs: number;
    readonly maxQueuedMs: number;
    /** First answered request to the transaction's end (or to the window's end while it is still open), summed. */
    readonly activeMs: number;
}

export interface IndexedDbTransactionWindow {
    /** Transactions of any lane open when the window started, and the readwrite ones among them. */
    readonly openAtStart: number;
    readonly openReadwriteAtStart: number;
    /** The window began before the oldest transaction still kept, so its counts are a lower bound. */
    readonly truncated: boolean;
    readonly outbound: IndexedDbTransactionLaneWindow;
    readonly inbound: IndexedDbTransactionLaneWindow;
    readonly other: IndexedDbTransactionLaneWindow;
}

class IndexedDbTransactionTimings {
    #nextSeq = 0;
    readonly #open = new Set<IndexedDbTransactionTiming>();
    readonly #recent: IndexedDbTransactionTiming[] = [];
    readonly #observed = new WeakSet<IDBDatabase>();

    /** The first lane a database is observed under is its lane: an owner labels it before its connection does. */
    observe(db: IDBDatabase, lane: IndexedDbTransactionLane): void {
        if (this.#observed.has(db)) {
            return;
        }
        this.#observed.add(db);
        // Resolved on every call, so whatever the prototype holds then (a test's spy, say) still opens the transaction.
        const prototype = Object.getPrototypeOf(db) as { transaction: (...args: unknown[]) => IDBTransaction; };
        Object.defineProperty(db, 'transaction', {
            configurable: true,
            writable: true,
            value: (...args: unknown[]): IDBTransaction => {
                const created = prototype.transaction.apply(db, args);
                this.#record(created, lane);
                return created;
            }
        });
    }

    mark(): IndexedDbTransactionMark {
        let openReadwriteAtStart = 0;
        for (const timing of this.#open) {
            if (timing.readwrite) {
                openReadwriteAtStart += 1;
            }
        }
        return { seq: this.#nextSeq, openAtStart: this.#open.size, openReadwriteAtStart };
    }

    summarize(mark: IndexedDbTransactionMark): IndexedDbTransactionWindow {
        const nowMs = readMonotonicNowMs();
        const lanes = new Map(INDEXED_DB_TRANSACTION_LANES.map((lane) => [lane, createLaneWindow()]));
        for (const timing of this.#recent) {
            if (timing.seq < mark.seq) {
                continue;
            }
            addToLaneWindow(lanes.get(timing.lane)!, timing, nowMs);
        }
        return {
            openAtStart: mark.openAtStart,
            openReadwriteAtStart: mark.openReadwriteAtStart,
            truncated: (this.#recent[0]?.seq ?? 0) > mark.seq,
            outbound: lanes.get('outbound')!,
            inbound: lanes.get('inbound')!,
            other: lanes.get('other')!
        };
    }

    #record(transaction: IDBTransaction, lane: IndexedDbTransactionLane): void {
        const timing: IndexedDbTransactionTiming = {
            seq: this.#nextSeq,
            lane,
            readwrite: transaction.mode !== 'readonly',
            createdAtMs: readMonotonicNowMs(),
            firstRequestAtMs: undefined,
            endedAtMs: undefined,
            requestCount: 0
        };
        this.#nextSeq += 1;
        this.#open.add(timing);
        this.#recent.push(timing);
        if (this.#recent.length > INDEXED_DB_TRANSACTION_TIMING_CAPACITY) {
            this.#recent.shift();
        }
        // A request's success and error events travel through its transaction, so a capturing listener sees each.
        const answered = (): void => {
            timing.firstRequestAtMs ??= readMonotonicNowMs();
            timing.requestCount += 1;
        };
        const ended = (): void => {
            timing.endedAtMs ??= readMonotonicNowMs();
            this.#open.delete(timing);
        };
        transaction.addEventListener('success', answered, true);
        transaction.addEventListener('error', answered, true);
        transaction.addEventListener('complete', ended);
        transaction.addEventListener('abort', ended);
    }
}

interface MutableLaneWindow {
    txCount: number;
    readwriteTxCount: number;
    requestCount: number;
    queuedMs: number;
    maxQueuedMs: number;
    activeMs: number;
}

function createLaneWindow(): MutableLaneWindow {
    return { txCount: 0, readwriteTxCount: 0, requestCount: 0, queuedMs: 0, maxQueuedMs: 0, activeMs: 0 };
}

function addToLaneWindow(window: MutableLaneWindow, timing: IndexedDbTransactionTiming, nowMs: number): void {
    const answeredAtMs = timing.firstRequestAtMs ?? timing.endedAtMs ?? nowMs;
    const queuedMs = Math.max(0, answeredAtMs - timing.createdAtMs);
    window.txCount += 1;
    window.readwriteTxCount += timing.readwrite ? 1 : 0;
    window.requestCount += timing.requestCount;
    window.queuedMs = roundMs(window.queuedMs + queuedMs);
    window.maxQueuedMs = roundMs(Math.max(window.maxQueuedMs, queuedMs));
    window.activeMs = roundMs(window.activeMs + Math.max(0, (timing.endedAtMs ?? nowMs) - answeredAtMs));
}

function roundMs(value: number): number {
    return Math.round(value * 10) / 10;
}

function readMonotonicNowMs(): number {
    return globalThis.performance?.now() ?? Date.now();
}

/** One recorder per realm: every observed connection of a page shares it, since they share its databases. */
export const indexedDbTransactionTimings = new IndexedDbTransactionTimings();
