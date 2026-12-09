import type { ALBrowserLockOptions, ALBrowserLocks } from '@shared/alm/storage/al-browser-locks.ts';

/**
 * One exclusive lock per name, shared by every tab of the browser, as the Web Locks API is: a request
 * waits its turn, and one its signal aborts while it waits is never granted.
 */
export function createInMemoryALBrowserLocks(): { readonly locks: ALBrowserLocks; readonly requests: readonly string[]; } {
    const tails = new Map<string, Promise<void>>();
    const requests: string[] = [];
    const request = async <T>(name: string, options: ALBrowserLockOptions, callback: () => Promise<T>): Promise<T> => {
        requests.push(name);
        const previous = tails.get(name) ?? Promise.resolve();
        const released = Promise.withResolvers<void>();
        tails.set(name, previous.then(() => released.promise));
        try {
            await waitUnlessAborted(previous, options.signal);
            return await callback();
        }
        finally {
            released.resolve();
        }
    };
    return { locks: { request }, requests };
}

async function waitUnlessAborted(previous: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
    const aborted = Promise.withResolvers<void>();
    signal?.addEventListener('abort', () => aborted.reject(new DOMException('aborted', 'AbortError')), { once: true });
    await Promise.race([previous, aborted.promise]);
}
