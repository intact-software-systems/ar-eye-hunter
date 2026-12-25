import type { APIResponse } from '@playwright/test';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { startRoomReadings } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/start-room-readings.ts';

const STARTED_AT = 1_800_000_000_000;

/** An answer the API gives after so long; `body` answers with HTTP 200. */
type Answer = Readonly<{ afterMs: number; }> & (Readonly<{ body: object; }> | Readonly<{ status: number; }> | Readonly<{ error: string; }>);

/** Readings of a room whose API answers these in turn, the last one again and again. */
function startReadings(answers: readonly Answer[]) {
    const asked: { readonly ms: number; readonly url: string; }[] = [];
    const readings = startRoomReadings({
        request: {
            get: async (url) => {
                const answer = answers[Math.min(asked.length, answers.length - 1)];
                asked.push({ ms: Date.now() - STARTED_AT, url });
                await new Promise((resolve) => setTimeout(resolve, answer.afterMs));
                if ('error' in answer) {
                    throw new Error(answer.error);
                }
                return toResponse(answer);
            }
        },
        apiListenBaseUrl: 'http://api',
        group: { applicationId: 'app', workspaceId: 'work space', groupId: 'room' },
        session: { accessToken: 'token', clientId: 'client' }
    });
    return { asked, readings };
}

function toResponse(answer: Readonly<{ body: object; }> | Readonly<{ status: number; }>): APIResponse {
    const response: Pick<APIResponse, 'ok' | 'status' | 'json' | 'dispose'> = {
        ok: () => 'body' in answer,
        status: () => 'status' in answer ? answer.status : 200,
        json: async () => 'body' in answer ? answer.body : {},
        dispose: async () => undefined
    };
    return response as APIResponse;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(STARTED_AT);
});

afterEach(() => {
    vi.useRealTimers();
});

const LISTED = { afterMs: 20, body: { activeSessions: [{ sessionId: 'session-a' }, { sessionId: 'session-b' }] } };

it('read the room once a second from the start, whatever the time an answer takes', async () => {
    const { asked, readings } = startReadings([LISTED]);
    await vi.advanceTimersByTimeAsync(2500);

    expect(asked.map(({ ms }) => ms)).toEqual([0, 1000, 2000]);
    expect(asked[0].url).toBe('http://api/api/state/apps/app/workspaces/work%20space/groups/room');
    expect(readings.readings.map(({ atEpochMs, answer }) => [atEpochMs - STARTED_AT, answer.right]))
        .toEqual([20, 1020, 2020].map((ms) => [ms, ['session-a', 'session-b']]));
    const stopped = readings.stop();
    await vi.advanceTimersByTimeAsync(0);
    await stopped;
});

it('keep a failed read as one of the readings, with its reason, and go on', async () => {
    const { readings } = startReadings([
        { afterMs: 10, status: 429 },
        { afterMs: 10, error: 'socket hang up' },
        { afterMs: 10, body: { sessions: [] } },
        { afterMs: 10, body: { activeSessions: [{ id: 'session-a' }] } },
        LISTED
    ]);
    await vi.advanceTimersByTimeAsync(4500);

    expect(readings.readings.map(({ answer }) => answer.left)).toEqual([
        'HTTP 429',
        'socket hang up',
        expect.stringContaining('no activeSessions'),
        expect.stringContaining('no sessionId'),
        undefined
    ]);
    const stopped = readings.stop();
    await vi.advanceTimersByTimeAsync(0);
    await stopped;
});

it('do not catch up after a slow read: the next one starts at once and the pace goes on from there', async () => {
    const { asked, readings } = startReadings([{ ...LISTED, afterMs: 2600 }, LISTED]);
    await vi.advanceTimersByTimeAsync(4700);

    expect(asked.map(({ ms }) => ms)).toEqual([0, 2600, 3600, 4600]);
    const stopped = readings.stop();
    await vi.advanceTimersByTimeAsync(0);
    await stopped;
});

it('stop with the reading under way among them, and take no more', async () => {
    const { asked, readings } = startReadings([{ ...LISTED, afterMs: 500 }]);
    await vi.advanceTimersByTimeAsync(100);
    const stopped = readings.stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopped;

    expect(asked).toHaveLength(1);
    expect(readings.readings).toHaveLength(1);
});
