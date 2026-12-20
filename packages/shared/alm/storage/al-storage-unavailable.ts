export const AL_STORAGE_UNAVAILABLE_CAUSES = [
    'missing',
    'open-failed',
    'quota',
    'closed',
    'evicted',
    'transaction-failed',
    'checkpoint-lag',
    'superseded'
] as const;

/**
 * Why a browser ALM store cannot persist: IndexedDB is absent (`missing`), its open request failed
 * (`open-failed`), a write hit the quota (`quota`), a `versionchange` closed the connection (`closed`),
 * the database vanished under the document (`evicted`), a transaction failed for another reason
 * (`transaction-failed`), a checkpoint store's oldest unsaved change outlived its recovery-lag bound
 * (`checkpoint-lag`), or another build reclaimed the database under a document that opened it before, which then
 * refuses it until it reloads (`superseded`).
 */
export type ALStorageUnavailableCause = typeof AL_STORAGE_UNAVAILABLE_CAUSES[number];

export interface ALStorageUnavailable {
    readonly cause: ALStorageUnavailableCause;
    readonly detail: string;
}

export class ALStorageUnavailableError extends Error {
    readonly unavailable: ALStorageUnavailable;

    constructor(unavailable: ALStorageUnavailable, options?: ErrorOptions) {
        super(unavailable.detail, options);
        this.name = 'ALStorageUnavailableError';
        this.unavailable = unavailable;
    }
}

const AL_STORAGE_UNAVAILABLE_CAUSES_BY_DOM_EXCEPTION_NAME: ReadonlyMap<string, ALStorageUnavailableCause> = new Map([
    ['QuotaExceededError', 'quota'],
    ['InvalidStateError', 'closed'],
    ['UnknownError', 'transaction-failed'],
    ['AbortError', 'transaction-failed'],
    ['TransactionInactiveError', 'transaction-failed']
]);

/** A write deadline, a corrupt row, a conflict or a defect keeps its own meaning: it is no storage failure. */
export function toALStorageUnavailable(error: Error): ALStorageUnavailable | undefined {
    if (error instanceof ALStorageUnavailableError) {
        return error.unavailable;
    }
    const cause = isDOMException(error)
        ? AL_STORAGE_UNAVAILABLE_CAUSES_BY_DOM_EXCEPTION_NAME.get(error.name)
        : undefined;
    return cause === undefined ? undefined : { cause, detail: `${error.name}: ${error.message}` };
}

/**
 * For a store that states every failure, the checkpoint: a corrupt row, a conflict or a defect that
 * `toALStorageUnavailable` leaves unmapped reads `transaction-failed` with the error's own message.
 */
export function toALStorageFailure(error: Error): ALStorageUnavailable {
    return toALStorageUnavailable(error) ?? { cause: 'transaction-failed', detail: error.message };
}

function isDOMException(error: Error): error is DOMException {
    return typeof DOMException !== 'undefined' && error instanceof DOMException;
}
