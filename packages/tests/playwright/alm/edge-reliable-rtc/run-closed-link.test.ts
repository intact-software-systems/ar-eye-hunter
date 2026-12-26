import { describe, expect, it } from 'vitest';

import { runClosedLink } from '../../../../../tests/playwright/alm/edge-reliable-rtc/closed-link/run-closed-link.ts';

const PAGE = {
    holdLink: () => undefined,
    disconnectLink: () => undefined,
    releaseLink: async () => undefined,
    startProbe: () => undefined,
    stopProbe: () => undefined
};

describe('a link that is silenced', () => {
    it('is freed again when only a part of the cut could be made', async () => {
        let isStopped = false;
        const closing = runClosedLink({
            plan: { fault: 'silent', choice: 'busiest', closeAfterMs: 5_000, holdMs: 1_000, probeIntervalMs: 0 },
            startedAtMs: 0,
            nowMs: () => 0,
            waitUntil: async () => undefined,
            getPage: () => PAGE,
            readLayout: async () => ({ a: ['b'], b: ['a', 'c'], c: ['b'] }),
            prepareCut: async () => ({
                start: async () => {
                    throw new Error('one of two rules failed');
                },
                stop: () => {
                    isStopped = true;
                }
            }),
            keepPresent: () => undefined
        });

        await expect(closing).rejects.toThrow('one of two rules failed');
        expect(isStopped).toBe(true);
    });
});
