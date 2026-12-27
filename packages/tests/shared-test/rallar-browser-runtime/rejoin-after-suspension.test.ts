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
            { topic: 'completed', afterMs: 5_900, attempt: 1, connectedBy: 'rejoin' }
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
            { topic: 'completed', afterMs: 500, attempt: 2, connectedBy: 'operation' }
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
            { topic: 'completed', afterMs: ONE_HOUR_MS, attempt: 117, connectedBy: 'rejoin' }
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
