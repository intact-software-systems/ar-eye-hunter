// @vitest-environment happy-dom
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarWsLifecycleListener } from '@shared-web/browser/rallar.ts';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { watchTownClockLoss } from '../../../apps/grumpy-town/src/online/watch-town-clock-loss.ts';

const CLOCK_ENDED = 'server-clock-ended: expired';

afterEach(() => vi.restoreAllMocks());

const closedSocket = {
    connectState: 'idle',
    readyState: 'closed',
    isOpen: false,
    reconnecting: false,
    reconnectEnabled: false,
    reconnectAttempts: 0,
    maxReconnectAttempts: 0,
    reconnectExhausted: false
} as const;

function endConnection(
    reason: string,
    restore: (signal: AbortSignal) => Promise<void>,
    failed: (error: Error) => void
): AbortController {
    let listener: RallarWsLifecycleListener | undefined;
    const lifetime = new AbortController();
    watchTownClockLoss(
        {
            ws: {
                onLifecycle: (callback) => {
                    listener = callback;
                    return () => {};
                }
            }
        },
        lifetime.signal,
        restore,
        failed
    );
    void listener!({ kind: 'disconnected', atEpochMs: 100, status: closedSocket, reason });
    return lifetime;
}

it('ends clock recovery at the first denial of the seat and reports it', async () => {
    const denial = new ApiHttpError('POST', '/presence', 403, 'Forbidden');
    const restore = vi.fn(async () => {
        throw denial;
    });
    const failed = vi.fn();
    const lifetime = endConnection(CLOCK_ENDED, restore, failed);
    // A retried denial is reported only once the schedule is spent; the first retry waits 500 ms.
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith(denial), { timeout: 400 });
    lifetime.abort();
});

it.each(['background', 'offline'])('waits for the %s game to be reachable before starting a fresh clock', async (condition) => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(condition === 'background');
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(condition !== 'offline');
    const restore = vi.fn(async () => {});
    const lifetime = endConnection(CLOCK_ENDED, restore, vi.fn());
    await Promise.resolve();
    expect(restore).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    online.mockReturnValue(true);
    if (condition === 'background') {
        document.dispatchEvent(new Event('visibilitychange'));
    }
    else {
        window.dispatchEvent(new Event('online'));
    }
    await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());
    lifetime.abort();
});

it('returns to the town when the page gave up reconnecting its socket', async () => {
    const returns: string[] = [];
    const lifetime = endConnection('reconnect-exhausted', async () => {
        returns.push('restored');
    }, vi.fn());

    await vi.waitFor(() => expect(returns).toEqual(['restored']), { timeout: 400 });
    lifetime.abort();
});

it.each(['connection-replaced', 'rallar-disconnect'])('never returns to the town by itself after %s', async (reason) => {
    const returns: string[] = [];
    vi.useFakeTimers();
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const lifetime = endConnection(reason, async () => {
        returns.push('restored');
    }, vi.fn());

    await vi.advanceTimersByTimeAsync(60_000);

    expect(returns).toEqual([]);
    lifetime.abort();
});
