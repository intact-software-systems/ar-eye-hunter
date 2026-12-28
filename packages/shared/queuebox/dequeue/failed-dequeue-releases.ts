import { toError, toErrorSummaryLine } from '../../resilience/to-error.ts';
import { ResourceInboxLostReservationError } from '../queue-box-types.ts';
import { toDequeuedKeyText } from './dequeue-lane-flight.ts';

export namespace FailedDequeueReleases {
    export interface Input<V> {
        readonly nowEpochMs: () => number;
        /** False for a released row that is finished. */
        readonly willRunAgain: (released: V) => boolean;
        readonly log: Pick<Console, 'warn'>;
    }
}

interface FailedRelease<K, V> {
    readonly key: K;
    readonly failedAtMs: number;
    readonly release: () => Promise<V>;
}

interface LateRelease<K> {
    readonly key: K;
    readonly heldUntilMs: number;
}

/** The wait after a release failed again, before the next one is tried. */
const RETRY_INTERVAL_MS = 1_000;

/** How long a row released late goes ahead of its context, which is free after that if another server took the row. */
const RUN_AGAIN_WINDOW_MS = 5_000;

/**
 * The claimed rows of one reader whose release failed, as when the database went out of reach while they ran. Such a row
 * may still be reserved, so nothing else can take it until its claim lapses; its release is tried again until then. The
 * claim itself guards each try: a row that is no longer this claim's stays as it is.
 */
export class FailedDequeueReleases<K, V> {
    private readonly input: FailedDequeueReleases.Input<V>;
    private readonly failed = new Map<string, FailedRelease<K, V>>();
    private readonly runningAgain = new Map<string, LateRelease<K>>();
    private nextTryAtMs = 0;

    constructor(input: FailedDequeueReleases.Input<V>) {
        this.input = input;
    }

    add(key: K, release: () => Promise<V>): void {
        this.failed.set(toDequeuedKeyText(key), { key, failedAtMs: this.input.nowEpochMs(), release });
    }

    /** The rows that may still be reserved. */
    getUnreleasedKeys(): K[] {
        return [...this.failed.values()].map(({ key }) => key);
    }

    /** The rows released late that have yet to run again, ahead of the newer rows of their context. */
    getRunningAgainKeys(): K[] {
        const nowMs = this.input.nowEpochMs();
        return [...this.runningAgain.values()].filter(({ heldUntilMs }) => nowMs < heldUntilMs).map(({ key }) => key);
    }

    /** When the next try is due, possibly in the past; absent while no row waits. */
    getNextTryAtMs(): number | undefined {
        return this.failed.size === 0 ? undefined : this.nextTryAtMs;
    }

    recordClaimed(key: K): void {
        this.runningAgain.delete(toDequeuedKeyText(key));
    }

    forgetBefore(atMs: number): void {
        for (const [keyText, { failedAtMs }] of this.failed) {
            if (failedAtMs < atMs) {
                this.failed.delete(keyText);
            }
        }
    }

    /**
     * Releases one row after another, so that they share one connection; the first failure ends the try and goes last.
     * True once a row no longer waits, so that its context has work again.
     */
    async tryAgain(): Promise<boolean> {
        let hasFreedRow = false;
        for (const [keyText, failed] of [...this.failed]) {
            const error = await this.releaseLate(failed);
            // A row claimed anew meanwhile may have failed to release anew: that release waits its own turn.
            const isLatest = this.failed.get(keyText) === failed;
            if (isLatest) {
                this.failed.delete(keyText);
            }
            if (error !== undefined) {
                if (isLatest) {
                    this.failed.set(keyText, failed);
                }
                this.nextTryAtMs = this.input.nowEpochMs() + RETRY_INTERVAL_MS;
                this.input.log.warn(
                    `Releasing a claimed row failed again; ${this.failed.size} wait. ${toErrorSummaryLine(error)}`
                );
                return hasFreedRow;
            }
            hasFreedRow = true;
        }
        return hasFreedRow;
    }

    /** Resolves with the error of a release worth trying again; a lost claim is no longer this reader's to release. */
    private async releaseLate({ key, release }: FailedRelease<K, V>): Promise<Error | undefined> {
        try {
            this.recordReleased(key, await release());
            return undefined;
        }
        catch (error) {
            return error instanceof ResourceInboxLostReservationError ? undefined : toError(error);
        }
    }

    private recordReleased(key: K, released: V): void {
        const nowMs = this.input.nowEpochMs();
        for (const [keyText, { heldUntilMs }] of this.runningAgain) {
            if (heldUntilMs <= nowMs) {
                this.runningAgain.delete(keyText);
            }
        }
        if (this.input.willRunAgain(released)) {
            this.runningAgain.set(toDequeuedKeyText(key), { key, heldUntilMs: nowMs + RUN_AGAIN_WINDOW_MS });
        }
    }
}
