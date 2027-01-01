// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { StageConnection } from '../../../apps/rallar-stage/src/connection/stage-connection.ts';
import { FakeStageRallar } from './stage-fakes.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const neverAnswered = (): Promise<void> => new Promise(() => {});

function openConnection(enterRoom: () => Promise<void>) {
    const connection = new StageConnection({ ws: new FakeStageRallar().facade.ws, enterRoom, changed: () => {} });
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

it('does not count the time that the page is hidden', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const connection = openConnection(neverAnswered);
    await vi.advanceTimersByTimeAsync(60_000);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(6_999);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: false });
});

it('does not turn slow after it stopped', async () => {
    const connection = openConnection(neverAnswered);
    await vi.advanceTimersByTimeAsync(1_000);
    connection.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connection.getState()).toEqual({ kind: 'entering', isSlow: false });
});
