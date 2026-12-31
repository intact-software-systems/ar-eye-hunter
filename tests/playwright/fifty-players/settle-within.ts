import { setTimeout as sleep } from 'node:timers/promises';

/** Playwright's mouse and keyboard wait for a page that hangs without an end, so the caller sets one. */
export async function settleWithin<T>(work: Promise<T>, limitMs: number, step: string): Promise<T> {
    const settled = new AbortController();
    try {
        return await Promise.race([
            work,
            sleep(limitMs, undefined, { signal: settled.signal }).then(() => {
                throw new Error(`could not ${step} within ${limitMs / 1000} s`);
            })
        ]);
    }
    finally {
        settled.abort();
    }
}
