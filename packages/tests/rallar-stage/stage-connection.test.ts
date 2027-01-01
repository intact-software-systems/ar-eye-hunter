// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import type { RallarWsLifecycleListener, RallarWsStatus } from '@shared-web/browser/rallar-realtime-facade.ts';

import { StageConnection } from '../../../apps/rallar-stage/src/connection/stage-connection.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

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

/** The page's socket, which tells its status and its end to everyone who listens. */
class FakeSocket {
    private current = OPEN;
    private readonly lifecycle = new Set<RallarWsLifecycleListener>();
    private readonly statuses = new Set<(status: RallarWsStatus) => void>();

    status(): RallarWsStatus {
        return this.current;
    }

    onLifecycle(listener: RallarWsLifecycleListener): () => void {
        this.lifecycle.add(listener);
        return () => this.lifecycle.delete(listener);
    }

    onStatus(listener: (status: RallarWsStatus) => void): () => void {
        this.statuses.add(listener);
        listener(this.current);
        return () => this.statuses.delete(listener);
    }

    changeStatus(status: RallarWsStatus): void {
        this.current = status;
        this.statuses.forEach((listener) => listener(status));
    }

    end(reason: string): void {
        this.changeStatus(ENDED);
        this.lifecycle.forEach((listener) => void listener({ kind: 'disconnected', reason, atEpochMs: 0, status: ENDED }));
    }
}

const neverAnswered = (): Promise<void> => new Promise(() => {});

function openConnection(enterRoom: () => Promise<void>, ws = new FakeSocket()) {
    const connection = new StageConnection({ ws, enterRoom, changed: () => {} });
    onTestFinished(() => connection.stop());
    connection.enter();
    return connection;
}

it('says after 7 seconds that a server which never answers cannot be reached, and keeps saying so', async () => {
    const connection = openConnection(neverAnswered);
    await vi.advanceTimersByTimeAsync(6_999);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: false });
    await vi.advanceTimersByTimeAsync(1);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: true });
});

it('says nothing about a page that entered in time', async () => {
    const connection = openConnection(async () => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connection.getState()).toEqual({ kind: 'here' });
});

it('counts only the time that the page is shown', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const connection = openConnection(neverAnswered);
    await vi.advanceTimersByTimeAsync(60_000);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(6_999);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: false });
    await vi.advanceTimersByTimeAsync(1);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: true });
});

it('does not turn slow after it stopped', async () => {
    const connection = openConnection(neverAnswered);
    await vi.advanceTimersByTimeAsync(1_000);
    connection.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: false });
});

it('says that a visible page without a network cannot reach the server', async () => {
    const ws = new FakeSocket();
    const connection = openConnection(async () => {}, ws);
    await vi.advanceTimersByTimeAsync(0);
    expect(connection.getState()).toEqual({ kind: 'here' });

    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    ws.end('reconnect-exhausted');
    await vi.advanceTimersByTimeAsync(7_000);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: true });

    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(connection.getState()).toEqual({ kind: 'here' });
});

it('goes on saying that the server cannot be reached when the platform gives up its socket, until it is back', async () => {
    const ws = new FakeSocket();
    let answer = async (): Promise<void> => {};
    const connection = openConnection(() => answer(), ws);
    await vi.advanceTimersByTimeAsync(0);
    const wayBack = Promise.withResolvers<void>();
    answer = () => wayBack.promise;

    ws.changeStatus(RECONNECTING);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: true });
    ws.end('reconnect-exhausted');
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: true });

    wayBack.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(connection.getState()).toEqual({ kind: 'here' });
});
