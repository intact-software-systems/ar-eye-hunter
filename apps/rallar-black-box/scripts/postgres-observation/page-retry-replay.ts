import { RetryReplay } from './retry-replay.ts';

/** This page's replay; none where the worker assigned the page no mode. */
export const retryReplay = typeof window !== 'undefined' && window.__retryMode
    ? new RetryReplay(window.__retryMode)
    : undefined;

if (retryReplay) {
    Object.defineProperty(globalThis, '__readRetryReplay', { value: () => retryReplay.snapshot() });
}
