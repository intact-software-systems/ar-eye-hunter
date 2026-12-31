import { RetryReplay } from './retry-replay.ts';

/** This page's replay; none where the worker assigned the page no mode. */
export const pageRetryReplay = typeof window !== 'undefined' && window.__retryMode
    ? new RetryReplay(window.__retryMode)
    : undefined;

if (pageRetryReplay) {
    Object.defineProperty(globalThis, '__readRetryReplay', { value: () => pageRetryReplay.snapshot() });
}
