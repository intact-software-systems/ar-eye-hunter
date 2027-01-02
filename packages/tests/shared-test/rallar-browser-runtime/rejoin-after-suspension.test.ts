// @vitest-environment happy-dom
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { BlackBoxRallarConnectionConfig } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarRuntime } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime-contract.ts';
import { decodeBlackBoxRallarConnectionConfig } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/decode-black-box-rallar-connection-config.ts';
import { computeRoomEntries } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/room-entries/compute-room-entries.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarWsLifecycleEvent, RallarWsLifecycleListener } from '@shared-web/browser/rallar-realtime-facade.ts';

import {
    events,
    facade,
    loadRuntime,
    resetFacade
} from './browser-rallar-runtime-test-harness.ts';

const CLOCK_ENDED = 'server-clock-ended: Remote clock observation has expired.';
const START_EPOCH_MS = 1_800_000_000_000;
const ONE_HOUR_MS = 3_600_000;
const UNREFUSED_JOIN = { answered503: 0, askedAgain: 0 };
const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-a', groupId: 'room-1' };
/** What a recipe states; the page's own decoder reads it, as it reads every connect's. */
const connect = {
    connection: 'aliceRtc',
    actor: 'alice',
    roomId: 'room-1',
    roomRef,
    rallar: {
        apiBaseUrl: 'https://api.example.test',
        username: 'alice',
        password: 'secret',
        applicationId: 'app-1',
        workspaceId: 'workspace-a',
        transport: 'messages.ws',
        typeId: 'chat.message',
        topicId: 'chat'
    }
};

let listeners: Set<RallarWsLifecycleListener>;

/** The product states `connected` within the connect, before its promise resolves, and `disconnected` once it ended. */
function tellSocket(event: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>): void {
    for (const listener of [...listeners]) {
        void listener({ ...event, atEpochMs: Date.now(), status: facade.rallar.ws.status() });
    }
}

async function disconnect(reason: string): Promise<void> {
    // The double's disconnect leaves it idle, as the product is once a connection ended.
    await facade.rallar.disconnect();
    tellSocket({ kind: 'disconnected', reason });
    await vi.advanceTimersByTimeAsync(0);
}

function toConfig(rejoin: string | undefined): BlackBoxRallarConnectionConfig {
    return decodeBlackBoxRallarConnectionConfig({
        ...connect,
        rallar: { ...connect.rallar, ...(rejoin === undefined ? {} : { rejoin }) }
    });
}

async function connectPage(rejoin: string | undefined): Promise<BlackBoxRallarRuntime> {
    const runtime = await loadRuntime();
    await runtime.connect(toConfig(rejoin));
    events.length = 0;
    return runtime;
}

/** What a run's report reads from this page's events, as the run's file holds them. */
function roomEntries(): object {
    const rows = events.map(({ topic, data }) => ({ agentId: 'alice', value: { topic, payload: { data } } }));
    return computeRoomEntries(['alice'], JSON.parse(JSON.stringify(rows)));
}

function rejoinEvents(): readonly object[] {
    return events.filter((event) => event.topic.startsWith('rallar.browser.rejoin.')).map((event) => ({
        topic: event.topic.slice('rallar.browser.rejoin.'.length),
        afterMs: event.atEpochMs - START_EPOCH_MS,
        ...(typeof event.data === 'object' ? event.data : {}),
        ...(event.error === undefined ? {} : { error: event.error.message })
    }));
}

beforeEach(() => {
    vi.useFakeTimers({ now: START_EPOCH_MS });
    resetFacade();
    listeners = new Set();
    facade.behavior.wsOnLifecycle.mockImplementation((listener) => {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    });
    facade.behavior.connect.mockImplementation(async () => tellSocket({ kind: 'connected' }));
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('a page whose connect states no rejoin', () => {
    it.each([undefined, 'none'])('stays away once its server clock ends, and states nothing (rejoin %s)', async (rejoin) => {
        const runtime = await connectPage(rejoin);
        const before = { connects: facade.records.connectionAttempts.length, joins: facade.records.roomJoins.length };

        await disconnect(CLOCK_ENDED);
        await vi.advanceTimersByTimeAsync(300_000);

        expect(facade.records.connectionAttempts).toHaveLength(before.connects);
        expect(facade.records.roomJoins).toHaveLength(before.joins);
        expect(rejoinEvents()).toEqual([]);
        await expect(runtime.resumeConnection()).rejects.toThrow('rallar.rejoin');
    });

    it('refuses a rejoin the page does not know', () => {
        expect(() => toConfig('always')).toThrow('unsupported value');
    });
});

describe('a page whose connect states rejoin after-suspension', () => {
    it('connects and enters its room again, and states when it left, why, its attempt and its return', async () => {
        await connectPage('after-suspension');
        await vi.advanceTimersByTimeAsync(5_000);
        facade.behavior.connect.mockImplementationOnce(async () => {
            await new Promise((resolve) => setTimeout(resolve, 700));
            tellSocket({ kind: 'connected' });
        });
        facade.behavior.roomJoin.mockImplementationOnce(async () => {
            await new Promise((resolve) => setTimeout(resolve, 200));
        });

        await disconnect(CLOCK_ENDED);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(rejoinEvents()).toEqual([
            { topic: 'disconnected', afterMs: 5_000, reason: CLOCK_ENDED, rejoins: true },
            { topic: 'attempt_started', afterMs: 5_000, attempt: 1, connectState: 'idle' },
            { topic: 'connected', afterMs: 5_700, connectedBy: 'rejoin' },
            { topic: 'completed', afterMs: 5_900, attempt: 1, connectedBy: 'rejoin', roomJoin: { ...UNREFUSED_JOIN, durationMs: 200 } }
        ]);
        expect(facade.records.connectionAttempts).toHaveLength(2);
        expect(facade.records.roomJoins.map(([room]) => room)).toEqual(['room-1', 'room-1']);
        expect(facade.records.roomJoins.at(-1)?.[1]).toMatchObject({
            scope: { applicationId: 'app-1', workspaceId: 'workspace-a' }
        });
    });

    it('keeps the subscription, the connection name and the sends of its recipe', async () => {
        const runtime = await connectPage('after-suspension');
        await disconnect(CLOCK_ENDED);
        await vi.advanceTimersByTimeAsync(1_000);
        events.length = 0;

        const [listener] = facade.records.typedWsListeners;
        if (listener === undefined) {
            throw new Error('The connect subscribed no typed channel.');
        }
        await listener({ text: 'after the return' }, {
            typeId: 'chat.message',
            topicId: 'chat',
            contextId: 'room-1',
            resourceId: 'room-1',
            receivedAtEpochMs: START_EPOCH_MS,
            transport: 'ws',
            senderId: 'bob-session',
            payload: { text: 'after the return' },
            traceId: 'trace-1',
            raw: {
                id: { v: 4, msgId: 'message-1', ts: 1, senderId: 'bob-session', traceId: 'trace-1' },
                route: { topicId: 'chat', contextId: 'room-1', resourceId: 'room-1' },
                payload: { typeId: 'chat.message', contentType: 'application/json', resource: '{}' }
            },
            reply: async () => {
                throw new Error('This arrival is not replied to.');
            }
        });
        const sent = await runtime.sendMessage({
            connection: 'aliceRtc',
            carrier: 'ws',
            typeId: 'chat.message',
            topicId: 'chat',
            payload: { text: 'sent after the return' },
            handleId: 'h-1',
            timeoutMs: 100
        });

        expect(sent).toMatchObject({ handleId: 'h-1', status: 'queued' });
        expect(facade.records.typedWsListeners).toHaveLength(1);
        expect(facade.records.typedUnsubscribeCount).toBe(0);
        expect(events.filter((event) => event.kind === 'message')).toEqual([
            expect.objectContaining({ topic: 'rallar.browser.ws.message', connection: 'aliceRtc', senderId: 'bob-session' })
        ]);
        expect(events.map((event) => event.topic)).toContain('rallar.browser.messages.send_completed');
    });

    it('names the operation that connected the page before its next attempt', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        await connectPage('after-suspension');
        facade.behavior.connect.mockRejectedValueOnce(new Error('unreachable'));
        await disconnect(CLOCK_ENDED);
        await vi.advanceTimersByTimeAsync(100);
        // A send connects first: the product shares its connection with whatever asks next.
        await facade.rallar.connect();
        facade.behavior.connect.mockResolvedValue(undefined);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(rejoinEvents()).toEqual([
            { topic: 'disconnected', afterMs: 0, reason: CLOCK_ENDED, rejoins: true },
            { topic: 'attempt_started', afterMs: 0, attempt: 1, connectState: 'idle' },
            { topic: 'attempt_failed', afterMs: 0, attempt: 1, error: 'unreachable' },
            { topic: 'connected', afterMs: 100, connectedBy: 'operation' },
            { topic: 'attempt_started', afterMs: 500, attempt: 2, connectState: 'connected' },
            { topic: 'completed', afterMs: 500, attempt: 2, connectedBy: 'operation', roomJoin: { ...UNREFUSED_JOIN, durationMs: 0 } }
        ]);
    });

    it('states that it gave up, stays away, and comes back when something outside the page resumes it', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const runtime = await connectPage('after-suspension');
        facade.behavior.connect.mockRejectedValue(new Error('unreachable'));
        await disconnect(CLOCK_ENDED);
        await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);

        expect(rejoinEvents().filter((event) => 'topic' in event && event.topic === 'attempt_failed')).toHaveLength(116);
        expect(rejoinEvents().at(-1)).toEqual({ topic: 'gave_up', afterMs: 895_500, attempt: 116, error: 'unreachable' });

        facade.behavior.connect.mockImplementation(async () => tellSocket({ kind: 'connected' }));
        events.length = 0;
        await runtime.resumeConnection();
        await vi.advanceTimersByTimeAsync(0);

        expect(rejoinEvents()).toEqual([
            { topic: 'resume_requested', afterMs: ONE_HOUR_MS },
            { topic: 'attempt_started', afterMs: ONE_HOUR_MS, attempt: 117, connectState: 'idle' },
            { topic: 'connected', afterMs: ONE_HOUR_MS, connectedBy: 'rejoin' },
            { topic: 'completed', afterMs: ONE_HOUR_MS, attempt: 117, connectedBy: 'rejoin', roomJoin: { ...UNREFUSED_JOIN, durationMs: 0 } }
        ]);
    });

    it('rejoins after the page gave up reconnecting its socket, and says so', async () => {
        await connectPage('after-suspension');
        await disconnect('reconnect-exhausted');
        await vi.advanceTimersByTimeAsync(0);

        expect(rejoinEvents().slice(0, 2)).toEqual([
            { topic: 'disconnected', afterMs: 0, reason: 'reconnect-exhausted', rejoins: true },
            { topic: 'attempt_started', afterMs: 0, attempt: 1, connectState: 'idle' }
        ]);
    });

    it('states a disconnect it does not rejoin after', async () => {
        await connectPage('after-suspension');
        await disconnect('connection-replaced');
        await vi.advanceTimersByTimeAsync(60_000);

        expect(rejoinEvents()).toEqual([
            { topic: 'disconnected', afterMs: 0, reason: 'connection-replaced', rejoins: false }
        ]);
    });

    it('ends with the runtime\'s close: no attempt follows it, and nothing can resume it', async () => {
        const runtime = await connectPage('after-suspension');
        facade.behavior.connect.mockRejectedValue(new Error('unreachable'));
        await disconnect(CLOCK_ENDED);
        const attempts = facade.records.connectionAttempts.length;

        await runtime.close();
        await vi.advanceTimersByTimeAsync(300_000);

        expect(facade.records.connectionAttempts).toHaveLength(attempts);
        expect(listeners.size).toBe(0);
        await expect(runtime.resumeConnection()).rejects.toThrow('rallar.rejoin');
    });
});

describe('a first connect that fails on a page hidden meanwhile', () => {
    let visibility: DocumentVisibilityState;

    function setVisibility(state: DocumentVisibilityState): void {
        visibility = state;
        document.dispatchEvent(new Event('visibilitychange'));
    }

    /** The product gives up a connect or a join that is under way when its page is hidden. */
    function failWhileHidden(behavior: 'connect' | 'roomJoin'): void {
        facade.behavior[behavior].mockImplementationOnce(async () => {
            setVisibility('hidden');
            throw new Error('page hidden');
        });
    }

    beforeEach(() => {
        visibility = 'visible';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    });

    it.each(
        [
            { behavior: 'connect', interrupted: {} },
            { behavior: 'roomJoin', interrupted: { roomJoin: { answered503: 0, askedAgain: 0, durationMs: 0 } } }
        ] as const
    )(
        'comes back once the page is shown when its $behavior failed, and states the join that failed and the return',
        async ({ behavior, interrupted }) => {
            const runtime = await loadRuntime();
            failWhileHidden(behavior);

            const connected = runtime.connect(toConfig('after-suspension'));
            await vi.advanceTimersByTimeAsync(3_000);
            expect(rejoinEvents()).toEqual([
                { topic: 'connect_interrupted', afterMs: 0, ...interrupted, error: 'page hidden' }
            ]);
            setVisibility('visible');
            await vi.advanceTimersByTimeAsync(0);

            await expect(connected).resolves.toMatchObject({ status: 'connected', roomId: 'room-1' });
            expect(rejoinEvents().at(-1)).toMatchObject({ topic: 'completed', afterMs: 3_000, attempt: 1 });
            expect(events.map((event) => event.topic)).not.toContain('rallar.browser.connect_failed');
            expect(listeners.size).toBeGreaterThan(0);
        }
    );

    describe('and the joins its run reports', () => {
        const unavailable = new ApiHttpError('POST', '/join', 503, '');
        const config = decodeBlackBoxRallarConnectionConfig({
            ...connect,
            rallar: { ...connect.rallar, rejoin: 'after-suspension', roomJoinAttempts: 4 }
        });

        /** What the library does with the options: it asks again while the predicate says so. */
        function joinAfter503(count: number, end: () => void): void {
            facade.behavior.roomJoin.mockImplementationOnce(async (_room, options) => {
                for (let attempt = 1; attempt <= count; attempt += 1) {
                    if (options?.shouldRetry?.(unavailable, attempt) !== true) {
                        throw unavailable;
                    }
                }
                end();
            });
        }

        function hideAndFail(): void {
            setVisibility('hidden');
            throw new Error('page hidden');
        }

        it('are one when the page was hidden during its join after a 503 and never came back', async () => {
            const runtime = await loadRuntime();
            joinAfter503(1, hideAndFail);
            const connected = expect(runtime.connect(config)).rejects.toThrow('runtime closed');
            await vi.advanceTimersByTimeAsync(100_000);
            await runtime.close();
            await connected;

            expect(roomEntries()).toMatchObject({ joins: 1, answered503: 1, askedAgain: 1, longestJoinMs: 0, returns: 0 });
        });

        it('hold the 503s of the join the page came back with', async () => {
            const runtime = await loadRuntime();
            joinAfter503(0, hideAndFail);
            const connected = runtime.connect(config);
            await vi.advanceTimersByTimeAsync(0);
            joinAfter503(2, () => undefined);
            setVisibility('visible');
            await vi.advanceTimersByTimeAsync(0);
            await connected;

            expect(roomEntries()).toMatchObject({ joins: 2, answered503: 2, askedAgain: 2, returns: 1 });
        });

        it('hold the join of a page that was hidden before it had asked', async () => {
            const runtime = await loadRuntime();
            failWhileHidden('connect');
            const connected = runtime.connect(config);
            await vi.advanceTimersByTimeAsync(0);
            setVisibility('visible');
            await vi.advanceTimersByTimeAsync(0);
            await connected;

            expect(roomEntries()).toMatchObject({ joins: 1, agentsWithJoin: 1, answered503: 0, returns: 1 });
        });

        it('hold the join of an attempt that failed', async () => {
            const runtime = await loadRuntime();
            failWhileHidden('connect');
            const connected = runtime.connect(config);
            await vi.advanceTimersByTimeAsync(0);
            joinAfter503(1, () => {
                throw new Error('cut off');
            });
            setVisibility('visible');
            await vi.advanceTimersByTimeAsync(60_000);
            await connected;

            expect(roomEntries()).toMatchObject({ joins: 2, answered503: 1, askedAgain: 1, returns: 1 });
        });
    });

    it('still rejoins after a later suspension, once for each', async () => {
        const runtime = await loadRuntime();
        failWhileHidden('roomJoin');
        const connected = runtime.connect(toConfig('after-suspension'));
        await vi.advanceTimersByTimeAsync(0);
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(0);
        await connected;
        events.length = 0;

        await disconnect(CLOCK_ENDED);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(rejoinEvents().filter((event) => 'topic' in event && event.topic === 'completed')).toHaveLength(1);
    });

    it('fails as before when the connect states no rejoin', async () => {
        const runtime = await loadRuntime();
        failWhileHidden('roomJoin');

        await expect(runtime.connect(toConfig(undefined))).rejects.toThrow('page hidden');
        expect(rejoinEvents()).toEqual([]);
    });

    it('fails as before when the page stayed visible', async () => {
        const runtime = await loadRuntime();
        facade.behavior.roomJoin.mockRejectedValueOnce(new Error('refused'));

        await expect(runtime.connect(toConfig('after-suspension'))).rejects.toThrow('refused');
        expect(rejoinEvents()).toEqual([]);
    });

    it('fails with the last error once the way back gives up', async () => {
        const runtime = await loadRuntime();
        failWhileHidden('connect');
        const connected = expect(runtime.connect(toConfig('after-suspension'))).rejects.toThrow('unreachable');
        await vi.advanceTimersByTimeAsync(0);
        facade.behavior.connect.mockRejectedValue(new Error('unreachable'));
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);

        await connected;
        expect(rejoinEvents().at(-1)).toMatchObject({ topic: 'gave_up', error: 'unreachable' });
        expect(listeners.size).toBe(0);
    });

    it('ends with the runtime\'s close while the page is still hidden', async () => {
        const runtime = await loadRuntime();
        failWhileHidden('connect');
        const connected = expect(runtime.connect(toConfig('after-suspension'))).rejects.toThrow('runtime closed');
        await vi.advanceTimersByTimeAsync(0);

        await runtime.close();
        await connected;
        expect(listeners.size).toBe(0);
    });
});
