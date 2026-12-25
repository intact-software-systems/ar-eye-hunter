import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    initWsLifecycle,
    type RallarWsLifecycleCloseInput,
    type RallarWsLifecycleRuntime,
    type RallarWsLifecycleSocketService
} from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { ConnectionContext, type WebSocketServerCallbacks } from '@shared/websocket/json-web-socket-server.ts';
import { readHoldsLiveLease } from './test-support/read-holds-live-lease.ts';

const CLOSE_FACTS: RallarWsLifecycleCloseInput = {
    sessionId: 'session-1',
    generationId: 'generation-1',
    generationStartedAtEpochMs: 1_000,
    disconnectedAtEpochMs: 2_000,
    reason: 'socket-closed'
};
const NEWER_CLOSE_FACTS: RallarWsLifecycleCloseInput = {
    ...CLOSE_FACTS,
    generationId: 'generation-2',
    generationStartedAtEpochMs: 1_001
};
const GROUP_CLEANUP = ['group-cleanup', CLOSE_FACTS] as const;
const CLIENT_DISCONNECT = ['client-disconnect', CLOSE_FACTS] as const;

describe('ws lifecycle service', () => {
    it('stores the group cleanup before it enqueues the client disconnect', async () => {
        const cleanup = Promise.withResolvers<void>();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: readHoldsLiveLease,
            storeGroupCleanup: () => cleanup.promise,
            storeClientDisconnect: storesEnqueue,
            scheduled: []
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP], released: [] });

        cleanup.resolve();
        await flushLifecycle();

        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP, CLIENT_DISCONNECT], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('lets an older close in flight finish when a newer generation of its session closes', async () => {
        const olderCleanup = Promise.withResolvers<void>();
        const cleanupStores = [() => olderCleanup.promise];
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: readHoldsLiveLease,
            storeGroupCleanup: () => (cleanupStores.shift() ?? storesEnqueue)(),
            storeClientDisconnect: storesEnqueue,
            scheduled: []
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        closeLifecycleSocket(callbacks, 'generation-2', 1_001);
        await flushLifecycle();
        olderCleanup.resolve();
        await flushLifecycle();

        expect(enqueuedFor(effects, 'generation-1')).toEqual([GROUP_CLEANUP, CLIENT_DISCONNECT]);
        expect(enqueuedFor(effects, 'generation-2')).toEqual([
            ['group-cleanup', NEWER_CLOSE_FACTS],
            ['client-disconnect', NEWER_CLOSE_FACTS]
        ]);
        expect(effects.released).toHaveLength(2);
        expect(new Set(effects.released)).toEqual(new Set([CLOSE_FACTS, NEWER_CLOSE_FACTS]));
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    // Each close ends only the generation it names and releases that generation's holder record, so none stands in for
    // another, in whichever order the session's sockets started.
    it.each([
        { waiting: CLOSE_FACTS, closing: NEWER_CLOSE_FACTS },
        { waiting: NEWER_CLOSE_FACTS, closing: CLOSE_FACTS }
    ])(
        'still writes a close waiting on a scheduled retry when another generation of its session closes ($waiting.generationId waits)',
        async ({ waiting, closing }) => {
            const scheduled: Array<() => Promise<void>> = [];
            silenceCloseFailureLogs();
            const disconnectStores = [failsToStore];
            const { callbacks, runtime, effects } = startRecordingLifecycle({
                readHoldsLease: readHoldsLiveLease,
                storeGroupCleanup: storesEnqueue,
                storeClientDisconnect: () => (disconnectStores.shift() ?? storesEnqueue)(),
                scheduled
            });

            closeLifecycleSocket(callbacks, waiting.generationId, waiting.generationStartedAtEpochMs);
            await flushLifecycle();
            expect(scheduled).toHaveLength(1);
            closeLifecycleSocket(callbacks, closing.generationId, closing.generationStartedAtEpochMs);
            await flushLifecycle();
            await scheduled.shift()?.();

            expect(enqueuedFor(effects, waiting.generationId)).toEqual([
                ['group-cleanup', waiting],
                ['client-disconnect', waiting],
                ['group-cleanup', waiting],
                ['client-disconnect', waiting]
            ]);
            expect(enqueuedFor(effects, closing.generationId)).toEqual([
                ['group-cleanup', closing],
                ['client-disconnect', closing]
            ]);
            expect(effects.released).toEqual([closing, waiting]);
            expect(runtime.getPendingCloseCount()).toBe(0);
        }
    );

    it('reads its own lease before enqueuing the closes of a socket it holds', async () => {
        const lease = Promise.withResolvers<boolean>();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(lease.promise),
            storeGroupCleanup: storesEnqueue,
            storeClientDisconnect: storesEnqueue,
            scheduled: []
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        expect(effects).toEqual({ enqueued: [], released: [] });

        lease.resolve(true);
        await flushLifecycle();

        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP, CLIENT_DISCONNECT], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('releases the close facts and enqueues no close when its own lease is not live', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(false),
            storeGroupCleanup: storesEnqueue,
            storeClientDisconnect: storesEnqueue,
            scheduled
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();

        expect(effects).toEqual({ enqueued: [], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
        expect(scheduled).toEqual([]);
    });

    it('reports only the first close it drops for a lease that is not live, not the later ones', async () => {
        const { callbacks, runtime, effects, droppedWithoutLease } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(false, false),
            storeGroupCleanup: storesEnqueue,
            storeClientDisconnect: storesEnqueue,
            scheduled: []
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        closeLifecycleSocket(callbacks, 'generation-2', 1_001);
        await flushLifecycle();

        expect(droppedWithoutLease).toEqual([CLOSE_FACTS]);
        expect(effects).toEqual({ enqueued: [], released: [CLOSE_FACTS, NEWER_CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('retries a throwing lease read on the enqueue retry schedule', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        silenceCloseFailureLogs();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(new Error('lease read failed'), true),
            storeGroupCleanup: storesEnqueue,
            storeClientDisconnect: storesEnqueue,
            scheduled
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();

        expect(effects).toEqual({ enqueued: [], released: [] });
        expect(runtime.getPendingCloseCount()).toBe(1);
        expect(scheduled).toHaveLength(1);

        await scheduled.shift()?.();

        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP, CLIENT_DISCONNECT], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('enqueues no more on a retry once its lease is lost after a failed disconnect', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        silenceCloseFailureLogs();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(true, false),
            storeGroupCleanup: storesEnqueue,
            storeClientDisconnect: failsToStore,
            scheduled
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        expect(scheduled).toHaveLength(1);

        await scheduled.shift()?.();

        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP, CLIENT_DISCONNECT], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
        expect(scheduled).toEqual([]);
    });

    it('never sends the disconnect when the cleanup fails and its lease is lost before the retry', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        silenceCloseFailureLogs();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(true, false),
            storeGroupCleanup: failsToStore,
            storeClientDisconnect: storesEnqueue,
            scheduled
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP], released: [] });
        expect(scheduled).toHaveLength(1);

        await scheduled.shift()?.();

        expect(effects).toEqual({ enqueued: [GROUP_CLEANUP], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
        expect(scheduled).toEqual([]);
    });

    it.each([false, true])(
        'stop joins a started cleanup and disconnect and schedules no retry when the disconnect fails: %s',
        async (disconnectFails) => {
            const cleanup = Promise.withResolvers<void>();
            const scheduled: Array<() => Promise<void>> = [];
            silenceCloseFailureLogs();
            const { callbacks, runtime, effects } = startRecordingLifecycle({
                readHoldsLease: readHoldsLiveLease,
                storeGroupCleanup: () => cleanup.promise,
                storeClientDisconnect: disconnectFails ? failsToStore : storesEnqueue,
                scheduled
            });
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();

            const stopping = runtime.stop();
            const completion = Promise.withResolvers<'stopped'>();
            void stopping.then(() => completion.resolve('stopped'));
            await flushLifecycle();

            expect(callbacks.has('ws-lifecycle-service')).toBe(false);
            expect(await Promise.race([completion.promise, Promise.resolve('running')])).toBe('running');

            cleanup.resolve();
            await stopping;

            expect(effects).toEqual({ enqueued: [GROUP_CLEANUP, CLIENT_DISCONNECT], released: [CLOSE_FACTS] });
            expect(scheduled).toEqual([]);
        }
    );

    it.each([
        { holdsLease: true, enqueued: [GROUP_CLEANUP, CLIENT_DISCONNECT] },
        { holdsLease: false, enqueued: [] }
    ])('stop joins a close whose lease read is in flight: holds lease $holdsLease', async ({ holdsLease, enqueued }) => {
        const lease = Promise.withResolvers<boolean>();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(lease.promise),
            storeGroupCleanup: storesEnqueue,
            storeClientDisconnect: storesEnqueue,
            scheduled: []
        });
        closeLifecycleSocket(callbacks, 'generation-1', 1_000);

        const stopping = runtime.stop();
        const completion = Promise.withResolvers<'stopped'>();
        void stopping.then(() => completion.resolve('stopped'));
        await flushLifecycle();

        expect(await Promise.race([completion.promise, Promise.resolve('running')])).toBe('running');
        expect(effects).toEqual({ enqueued: [], released: [] });

        lease.resolve(holdsLease);
        await stopping;

        expect(effects).toEqual({ enqueued, released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('clamps close capture time to each monotonic websocket generation start', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const captured: number[] = [];
        initWsLifecycle(createLifecycleSocketService(callbacks), {
            stoppedSocketCloseDelayMs: 20_000,
            now: () => 900,
            enqueueClientSessionDisconnect: (input) => {
                captured.push(input.disconnectedAtEpochMs);
                return Promise.resolve();
            },
            enqueueGroupSessionCleanup: storesEnqueue,
            hasCloseFacts: () => true,
            releaseCloseFacts: () => undefined,
            readHoldsLease: readHoldsLiveLease,
            onFirstCloseDroppedWithoutLease: () => undefined,
            retry: retryConfig()
        });

        closeLifecycleSocket(callbacks, 'generation-a', 1_000);
        await flushLifecycle();
        closeLifecycleSocket(callbacks, 'generation-b', 1_001);
        await flushLifecycle();

        expect(captured).toEqual([1_000, 1_001]);
    });
});

interface RecordingLifecycleInput {
    readonly readHoldsLease: () => Promise<boolean>;
    readonly storeGroupCleanup: () => Promise<void>;
    readonly storeClientDisconnect: () => Promise<void>;
    readonly scheduled: Array<() => Promise<void>>;
}

type RecordedEnqueue = readonly ['group-cleanup' | 'client-disconnect', RallarWsLifecycleCloseInput];

interface RecordedCloseEffects {
    readonly enqueued: RecordedEnqueue[];
    readonly released: RallarWsLifecycleCloseInput[];
}

interface RecordingLifecycle {
    readonly callbacks: Map<string, WebSocketServerCallbacks>;
    readonly runtime: RallarWsLifecycleRuntime;
    readonly effects: RecordedCloseEffects;
    /** The closes the lifecycle reported dropping because its lease was not live. */
    readonly droppedWithoutLease: readonly RallarWsLifecycleCloseInput[];
}

/** A lifecycle whose enqueue and release ports record, in order, each close they are given. */
function startRecordingLifecycle(input: RecordingLifecycleInput): RecordingLifecycle {
    const callbacks = new Map<string, WebSocketServerCallbacks>();
    const effects: RecordedCloseEffects = { enqueued: [], released: [] };
    const droppedWithoutLease: RallarWsLifecycleCloseInput[] = [];
    const releasedKeys = new Set<string>();
    const hasCloseFacts = (close: RallarWsLifecycleCloseInput) => !releasedKeys.has(toCloseFactsKey(close));
    // Like the API's enqueues, which build each command from the close facts when called, an enqueue whose facts
    // were already released fails before it sends anything.
    const enqueue = (command: RecordedEnqueue[0], close: RallarWsLifecycleCloseInput, store: () => Promise<void>) => {
        if (!hasCloseFacts(close)) {
            return Promise.reject(new Error(`${command} enqueued after its close facts were released`));
        }
        effects.enqueued.push([command, close]);
        return store();
    };
    const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), {
        stoppedSocketCloseDelayMs: 20_000,
        now: () => 2_000,
        enqueueClientSessionDisconnect: (close) => enqueue('client-disconnect', close, input.storeClientDisconnect),
        enqueueGroupSessionCleanup: (close) => enqueue('group-cleanup', close, input.storeGroupCleanup),
        hasCloseFacts,
        releaseCloseFacts: (close) => {
            releasedKeys.add(toCloseFactsKey(close));
            effects.released.push(close);
        },
        readHoldsLease: input.readHoldsLease,
        onFirstCloseDroppedWithoutLease: (close) => droppedWithoutLease.push(close),
        retry: retryConfig(input.scheduled)
    });
    return { callbacks, runtime, effects, droppedWithoutLease };
}

function toCloseFactsKey(close: RallarWsLifecycleCloseInput): string {
    return `${close.sessionId}:${close.generationId}`;
}

function enqueuedFor(effects: RecordedCloseEffects, generationId: string): RecordedEnqueue[] {
    return effects.enqueued.filter(([, close]) => close.generationId === generationId);
}

function storesEnqueue(): Promise<void> {
    return Promise.resolve();
}

function failsToStore(): Promise<void> {
    return Promise.reject(new Error('enqueue failed'));
}

/**
 * Answers successive own-lease reads in order; an `Error` answer rejects that read. A read beyond the answers fails
 * the test when it finishes, since the lifecycle would otherwise turn it into one more scheduled retry.
 */
function answerLeaseReads(...answers: ReadonlyArray<boolean | Error | Promise<boolean>>): () => Promise<boolean> {
    const remaining = [...answers];
    let unansweredReads = 0;
    onTestFinished(() => {
        expect(unansweredReads, 'own-lease reads beyond the answers the test gave').toBe(0);
    });
    return () => {
        const answer = remaining.shift();
        if (answer === undefined) {
            unansweredReads += 1;
            return Promise.reject(new Error('own-lease read beyond the answers the test gave'));
        }
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    };
}

function silenceCloseFailureLogs(): void {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
}

function createLifecycleSocketService(
    callbacks: Map<string, WebSocketServerCallbacks>
): RallarWsLifecycleSocketService {
    return {
        socket: {
            isAcceptingConnections: true,
            onWebsocketCallbacksDo: (id, callback) => {
                callbacks.set(id, callback);
            },
            removeWebsocketCallbackById: (id) => callbacks.delete(id)
        }
    };
}

function closeLifecycleSocket(
    callbacks: Map<string, WebSocketServerCallbacks>,
    generationId: string,
    generationStartedAtEpochMs: number
): void {
    const connection = new ConnectionContext(
        { id: 'session-1', socket: new LifecycleTestWebSocket(), generationId, generationStartedAtEpochMs }
    );
    callbacks.get('ws-lifecycle-service')?.onClose?.(connection, new CloseEvent('close'));
}

class LifecycleTestWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly binaryType: BinaryType = 'blob';
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readonly readyState = WebSocket.OPEN;
    readonly url = 'ws://lifecycle-test';
    onclose = null;
    onerror = null;
    onmessage = null;
    onopen = null;

    close(): void {}

    send(): number {
        return 1;
    }
}

function retryConfig(scheduled: Array<() => Promise<void>> = []) {
    return {
        delaysMs: [1],
        schedule: (_delayMs: number, retry: () => Promise<void>) => {
            scheduled.push(retry);
            return () => undefined;
        }
    };
}

async function flushLifecycle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}
