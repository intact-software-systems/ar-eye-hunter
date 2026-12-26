/**
 * Every WebCrypto operation of the realm still running. WebCrypto works on no turn of the event loop and no fake clock
 * runs it, so on a loaded machine an operation outlasts any number of turns, and a clock moved on meanwhile passes the
 * times that the code awaiting it had yet to arm.
 */
const pendingOperations = new Set<Promise<void>>();

observeWebCrypto(Object.getPrototypeOf(globalThis.crypto.subtle));

/** Counts `operation` among the realm's pending ones until it settles, whichever way it does. */
export function holdWebCryptoOperation<T>(operation: Promise<T>): Promise<T> {
    const settled = operation.then(() => {}, () => {});
    pendingOperations.add(settled);
    void settled.then(() => pendingOperations.delete(settled));
    return operation;
}

/** Waits for every operation started so far, with no bound; false when none was pending. */
export async function settlePendingWebCrypto(): Promise<boolean> {
    if (pendingOperations.size === 0) {
        return false;
    }
    await Promise.all([...pendingOperations]);
    return true;
}

/** Every page and server double of a test shares the prototype, whichever `SubtleCrypto` it was handed. */
function observeWebCrypto(prototype: Record<string, SubtleCrypto['digest']>): void {
    // Each method but the constructor is an operation that returns a promise; `digest` stands for the type of them all.
    for (const name of Object.getOwnPropertyNames(prototype).filter((name) => name !== 'constructor')) {
        const operation = prototype[name]!;
        prototype[name] = function (this: SubtleCrypto, ...input) {
            return holdWebCryptoOperation(operation.apply(this, input));
        };
    }
}
