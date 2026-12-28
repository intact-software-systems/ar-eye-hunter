// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarWsLifecycleListener, RallarWsStatus } from '@shared-web/browser/rallar-realtime-facade.ts';

import { TownConnectionNotice } from '../../../apps/grumpy-town/src/online/connection/town-connection-notice.ts';
import { TownConnection } from '../../../apps/grumpy-town/src/online/connection/town-connection.ts';

const OPEN: RallarWsStatus = {
    connectState: 'connected',
    readyState: 'open',
    isOpen: true,
    reconnecting: false,
    reconnectEnabled: true,
    reconnectAttempts: 0,
    maxReconnectAttempts: 20,
    reconnectExhausted: false
};
const RECONNECTING: RallarWsStatus = { ...OPEN, readyState: 'closed', isOpen: false, reconnecting: true };
const ENDED: RallarWsStatus = { ...RECONNECTING, reconnecting: false, reconnectEnabled: false };
const RECONNECTING_TEXT = 'Connection lost. Reconnecting…';
const RETURNING = `${RECONNECTING_TEXT} [Reconnect]`;

/** A page in a town, with the notice its player reads and the server's answer to each way back. */
function openPage() {
    const lifecycle = new Set<RallarWsLifecycleListener>();
    const statuses = new Set<(status: RallarWsStatus) => void>();
    const lifetime = new AbortController();
    let status = OPEN;
    onTestFinished(() => lifetime.abort());
    const root = document.createElement('div');
    const server = { answer: async (): Promise<void> => {}, attempts: 0 };
    const notice = new TownConnectionNotice(root, () => connection.reconnect());
    const connection = new TownConnection({
        ws: {
            status: () => status,
            onLifecycle: (listener) => {
                lifecycle.add(listener);
                return () => lifecycle.delete(listener);
            },
            onStatus: (listener) => {
                statuses.add(listener);
                listener(OPEN);
                return () => statuses.delete(listener);
            }
        },
        signal: lifetime.signal,
        enterTown: () => {
            server.attempts += 1;
            return server.answer();
        },
        changed: (state) => notice.show(state)
    });
    return {
        server,
        connection,
        changeStatus: (next: RallarWsStatus) => {
            status = next;
            statuses.forEach((listener) => listener(next));
        },
        connect: () => lifecycle.forEach((listener) => void listener({ kind: 'connected', atEpochMs: 0, status: OPEN })),
        end: (reason: string) => lifecycle.forEach((listener) => void listener({ kind: 'disconnected', reason, atEpochMs: 0, status: ENDED })),
        read: () => {
            const button = root.querySelector('button')!;
            return `${root.querySelector('[role=status]')!.textContent}${button.hidden ? '' : ` [${button.textContent}]`}`;
        },
        stop: () => lifetime.abort(),
        press: () => root.querySelector('button')!.click()
    };
}

const unreachable = async (): Promise<void> => {
    throw new TypeError('Failed to fetch');
};

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('says nothing about a short drop, and that the connection is lost after 7 s, until the socket is back', async () => {
    const page = openPage();
    page.changeStatus(RECONNECTING);
    await vi.advanceTimersByTimeAsync(6_999);
    expect(page.read()).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    // The platform is trying; a button would have nothing to do.
    expect(page.read()).toBe(RECONNECTING_TEXT);
    page.changeStatus(OPEN);
    expect(page.read()).toBe('');
});

it('keeps trying through an outage of twelve minutes and returns by itself', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.changeStatus(ENDED);
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(12 * 60_000);
    expect(page.read()).toBe(RETURNING);

    page.server.answer = async () => {};
    await vi.advanceTimersByTimeAsync(8_000);
    expect(page.read()).toBe('');
});

it('says that the town could not be reached after fifteen minutes, and tries again when its player asks', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    expect(page.read()).toBe('Grumpy Town could not be reached. [Reconnect]');
    const { attempts } = page.server;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.server.attempts).toBe(attempts);

    page.server.answer = async () => {};
    page.press();
    expect(page.read()).toBe(RETURNING);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.read()).toBe('');
});

it('tries at once when its player asks during the wait between two attempts', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(60_000);
    const { attempts } = page.server;
    page.server.answer = async () => {};
    page.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.server.attempts).toBe(attempts + 1);
    expect(page.read()).toBe('');
});

it.each([
    { status: 403, told: 'You are no longer in this town. [Reconnect]' },
    { status: 404, told: 'This town no longer exists. [Reconnect]' }
])('stops at the server\'s answer $status and says "$told"', async ({ status, told }) => {
    const page = openPage();
    page.server.answer = async () => {
        throw new ApiHttpError('POST', '/presence', status, 'Refused');
    };
    page.end('server-clock-ended: expired');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.read()).toBe(told);
    expect(page.server.attempts).toBe(1);
});

it('never returns by itself once another tab has the connection, but offers it', async () => {
    const page = openPage();
    page.end('connection-replaced');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.server.attempts).toBe(0);
    expect(page.read()).toBe('Your town is open in another tab. Reconnecting here disconnects that tab. [Reconnect]');
    page.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.read()).toBe('');
});

it('says nothing when the page itself disconnects', async () => {
    const page = openPage();
    page.changeStatus(RECONNECTING);
    await vi.advanceTimersByTimeAsync(10_000);
    page.changeStatus(ENDED);
    page.end('rallar-disconnect');
    expect(page.read()).toBe('');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.read()).toBe('');
    expect(page.server.attempts).toBe(0);
});

it('offers the way back when the page is disconnected during it', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(10_000);
    page.end('rallar-disconnect');
    expect(page.read()).toBe('Grumpy Town could not be reached. [Reconnect]');
});

it('says nothing any more once its player is in another town', async () => {
    const page = openPage();
    page.server.answer = async () => {
        throw new ApiHttpError('POST', '/presence', 404, 'Refused');
    };
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(0);
    page.connection.settle();
    expect(page.read()).toBe('');
});

it('keeps trying the first entry, and says after 7 s that it is still connecting', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.connection.enter();
    await vi.advanceTimersByTimeAsync(6_999);
    expect(page.read()).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(page.read()).toBe('Still connecting to Grumpy Town… [Reconnect]');
    page.server.answer = async () => {};
    await vi.advanceTimersByTimeAsync(8_000);
    expect(page.read()).toBe('');

    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(7_000);
    expect(page.read()).toBe(RETURNING);
});

it('enters the town once the page is shown when the first entry ran on a hidden one', async () => {
    const page = openPage();
    showPage('hidden');
    page.server.answer = async () => {
        throw new Error('Cannot calibrate a hidden browser connection.');
    };
    page.connection.enter();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    page.server.answer = async () => {};
    showPage('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(page.server.attempts).toBe(1);
    expect(page.read()).toBe('');
});

it('offers no press on an offline device, where the page waits for the network', async () => {
    const page = openPage();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(7_000);
    expect(page.read()).toBe(RECONNECTING_TEXT);
    page.server.answer = unreachable;
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.read()).toBe(RETURNING);
});

it('tries and tells nothing more once the page has stopped', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(1_000);
    const { attempts } = page.server;
    page.stop();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(page.server.attempts).toBe(attempts);
    expect(page.read()).toBe('');
    expect(vi.getTimerCount()).toBe(0);
});

it('does not take a late success of an attempt that no longer counts for its return', async () => {
    const page = openPage();
    const late = Promise.withResolvers<void>();
    page.server.answer = () => late.promise;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(7_000);
    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    late.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.read()).toBe(RETURNING);
});

function showPage(visibility: DocumentVisibilityState): void {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
    document.dispatchEvent(new Event('visibilitychange'));
}

it('says nothing to a player who only looked at another tab, however long', async () => {
    const page = openPage();
    showPage('hidden');
    // The platform ends the connection of a hidden page.
    page.end('server-clock-ended: hidden');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const back = Promise.withResolvers<void>();
    page.server.answer = () => back.promise;
    showPage('visible');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(page.read()).toBe('');
    back.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.read()).toBe('');
});

it('says that the connection is lost when a page shown again cannot return for 7 s', async () => {
    const page = openPage();
    showPage('hidden');
    page.end('server-clock-ended: hidden');
    page.server.answer = unreachable;
    await vi.advanceTimersByTimeAsync(60_000);
    showPage('visible');
    await vi.advanceTimersByTimeAsync(6_999);
    expect(page.read()).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(page.read()).toBe(RETURNING);
});

it('goes on saying it when the platform gives up and the page takes over', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.changeStatus(RECONNECTING);
    await vi.advanceTimersByTimeAsync(150_000);
    const read: string[] = [];
    page.changeStatus(ENDED);
    read.push(page.read());
    page.end('reconnect-exhausted');
    read.push(page.read());
    await vi.advanceTimersByTimeAsync(1_000);
    read.push(page.read());
    expect(read).toEqual([RECONNECTING_TEXT, RETURNING, RETURNING]);
});

it('returns to the town when something else connected the page after it had given up', async () => {
    const page = openPage();
    page.server.answer = unreachable;
    page.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    page.server.answer = async () => {};
    page.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.read()).toBe('');
});
