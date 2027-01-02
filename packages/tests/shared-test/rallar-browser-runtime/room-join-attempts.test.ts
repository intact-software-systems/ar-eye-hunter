// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BlackBoxRallarConnectionConfig } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts';
import { decodeBlackBoxRallarConnectionConfig } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/decode-black-box-rallar-connection-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';

import { events, facade, loadRuntime, resetFacade } from './browser-rallar-runtime-test-harness.ts';

type JoinOptions = Parameters<BlackBoxBrowserRallarRuntimeDependency['rooms']['join']>[1];

const ANSWER_AFTER_MS = 30_000;

function toConfig(roomJoinAttempts: number | undefined): BlackBoxRallarConnectionConfig {
    return decodeBlackBoxRallarConnectionConfig({
        connection: 'aliceRtc',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            ...(roomJoinAttempts === undefined ? {} : { roomJoinAttempts })
        }
    });
}

function toRefusal(status: number): ApiHttpError {
    return new ApiHttpError('POST', '/join', status, '');
}

/** What the library does with the options: it asks again while an attempt is left and the predicate says so. */
function refuseJoins(statuses: readonly number[]): void {
    facade.behavior.roomJoin.mockImplementation(async (_room, options: JoinOptions) => {
        const maxAttempts = options?.maxAttempts ?? 1;
        for (let attempt = 1;; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, ANSWER_AFTER_MS));
            const status = statuses[attempt - 1];
            if (status === undefined) {
                return;
            }
            const refusal = toRefusal(status);
            if (attempt >= maxAttempts || options?.shouldRetry?.(refusal, attempt) !== true) {
                throw refusal;
            }
        }
    });
}

function roomJoinData(topic: string): object | undefined {
    return events
        .filter((event) => event.topic === topic)
        .map((event) => event.data)
        .find((data): data is object => typeof data === 'object' && data !== null && 'roomJoin' in data);
}

beforeEach(() => {
    vi.useFakeTimers();
    resetFacade();
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('a connect whose room join the server answers 503', () => {
    it('asks again as often as it states, and reports each 503, each repeat and the whole time', async () => {
        refuseJoins([503, 503]);
        const runtime = await loadRuntime();
        const connected = runtime.connect(toConfig(4));
        await vi.advanceTimersByTimeAsync(3 * ANSWER_AFTER_MS);

        await expect(connected).resolves.toMatchObject({ status: 'connected' });
        expect(facade.records.roomJoins).toHaveLength(1);
        expect(roomJoinData('rallar.browser.connect.phase_completed')).toMatchObject({
            phase: 'room-join',
            roomJoin: { answered503: 2, askedAgain: 2, durationMs: 90_000 }
        });
    });

    it('fails once its attempts are used up, and reports the last 503 too', async () => {
        refuseJoins([503, 503]);
        const runtime = await loadRuntime();
        const connected = expect(runtime.connect(toConfig(2))).rejects.toThrow('503');
        await vi.advanceTimersByTimeAsync(3 * ANSWER_AFTER_MS);

        await connected;
        expect(roomJoinData('rallar.browser.connect.phase_failed')).toMatchObject({
            phase: 'room-join',
            roomJoin: { answered503: 2, askedAgain: 1, durationMs: 60_000 }
        });
    });

    it('does not ask again after another refusal', async () => {
        refuseJoins([500]);
        const runtime = await loadRuntime();
        const connected = expect(runtime.connect(toConfig(4))).rejects.toThrow('500');
        await vi.advanceTimersByTimeAsync(ANSWER_AFTER_MS);

        await connected;
        expect(roomJoinData('rallar.browser.connect.phase_failed')).toMatchObject({
            roomJoin: { answered503: 0, askedAgain: 0 }
        });
    });

    it('asks once when it states no attempts', async () => {
        refuseJoins([503]);
        const runtime = await loadRuntime();
        const connected = expect(runtime.connect(toConfig(undefined))).rejects.toThrow('503');
        await vi.advanceTimersByTimeAsync(ANSWER_AFTER_MS);

        await connected;
        expect(facade.records.roomJoins[0]?.[1]).not.toHaveProperty('maxAttempts');
    });

    it.each([
        [0, 'roomJoinAttempts'],
        [1.5, 'roomJoinAttempts'],
        ['twice', 'finite number']
    ])('refuses %s attempts', (attempts, message) => {
        expect(() => toConfig(attempts as number)).toThrow(message);
    });
});
