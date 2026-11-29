import {
    describe,
    expect,
    it,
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

describe('ws lifecycle service', () => {
    it.each([false, true])('joins both started close enqueues when one fails: %s', async (fails) => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const client = Promise.withResolvers<void>();
        const group = Promise.withResolvers<void>();
        const scheduled: Array<() => Promise<void>> = [];
        const released: string[] = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), {
            now: () => 2_000,
            enqueueClientSessionDisconnect: () => client.promise,
            enqueueGroupSessionCleanup: () => group.promise,
            hasCloseFacts: () => true,
            releaseCloseFacts: (input) => released.push(input.sessionId),
            readHoldsLease: readHoldsLiveLease,
            retry: retryConfig(scheduled)
        });
        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        let completed = false;
        const stopping = Promise.resolve(runtime.stop()).then(() => {
            completed = true;
        });
        try {
            expect(callbacks.has('handle-ws-lifecycle')).toBe(false);
            if (fails) {
                client.reject(new Error('client enqueue failed'));
            }
            else {
                client.resolve();
            }
            await flushLifecycle();
            expect(completed, 'producer stop completed while group enqueue was still running').toBe(false);
            group.resolve();
            await stopping;
            expect(completed).toBe(true);
            expect(scheduled).toEqual([]);
            expect(released).toContain('session-1');
        }
        finally {
            client.resolve();
            group.resolve();
            await stopping;
            errors.mockRestore();
        }
    });

    it('reads its own lease before enqueuing both closes of a socket it holds', async () => {
        const lease = Promise.withResolvers<boolean>();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: () => lease.promise,
            scheduled: [],
            clientDisconnectFails: false
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        expect(effects).toEqual({ clientDisconnects: [], groupCleanups: [], released: [] });

        lease.resolve(true);
        await flushLifecycle();

        expect(effects).toEqual({
            clientDisconnects: [CLOSE_FACTS],
            groupCleanups: [CLOSE_FACTS],
            released: [CLOSE_FACTS]
        });
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('releases the close facts and enqueues no close when its own lease is not live', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(false),
            scheduled,
            clientDisconnectFails: false
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();

        expect(effects).toEqual({ clientDisconnects: [], groupCleanups: [], released: [CLOSE_FACTS] });
        expect(runtime.getPendingCloseCount()).toBe(0);
        expect(scheduled).toEqual([]);
    });

    it('retries a throwing lease read on the enqueue retry schedule', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(new Error('lease read failed'), true),
            scheduled,
            clientDisconnectFails: false
        });
        try {
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();

            expect(effects).toEqual({ clientDisconnects: [], groupCleanups: [], released: [] });
            expect(runtime.getPendingCloseCount()).toBe(1);
            expect(scheduled).toHaveLength(1);

            await scheduled.shift()?.();

            expect(effects).toEqual({
                clientDisconnects: [CLOSE_FACTS],
                groupCleanups: [CLOSE_FACTS],
                released: [CLOSE_FACTS]
            });
            expect(runtime.getPendingCloseCount()).toBe(0);
        }
        finally {
            errors.mockRestore();
        }
    });

    it('reads its own lease again on a retry and enqueues no more once it is lost', async () => {
        const scheduled: Array<() => Promise<void>> = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: answerLeaseReads(true, false),
            scheduled,
            clientDisconnectFails: true
        });
        try {
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();
            expect(scheduled).toHaveLength(1);

            await scheduled.shift()?.();

            expect(effects).toEqual({
                clientDisconnects: [CLOSE_FACTS],
                groupCleanups: [CLOSE_FACTS],
                released: [CLOSE_FACTS]
            });
            expect(runtime.getPendingCloseCount()).toBe(0);
            expect(scheduled).toEqual([]);
        }
        finally {
            errors.mockRestore();
        }
    });

    it('enqueues no close when it stops during the lease read', async () => {
        const lease = Promise.withResolvers<boolean>();
        const { callbacks, runtime, effects } = startRecordingLifecycle({
            readHoldsLease: () => lease.promise,
            scheduled: [],
            clientDisconnectFails: false
        });

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        const stopping = runtime.stop();
        lease.resolve(true);
        await stopping;

        expect(effects).toEqual({ clientDisconnects: [], groupCleanups: [], released: [CLOSE_FACTS] });
    });

    it('schedules durable enqueue failure after attempting both cleanup commands', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const failure = new Error('durable client cleanup unavailable');
        const scheduled: Array<() => Promise<void>> = [];
        const groupCleanupInputs: RallarWsLifecycleCloseInput[] = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.reject(failure)),
            enqueueGroupSessionCleanup: (input: RallarWsLifecycleCloseInput) => {
                groupCleanupInputs.push(input);
                return Promise.resolve();
            },
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: readHoldsLiveLease,
            retry: retryConfig(scheduled)
        };
        initWsLifecycle(createLifecycleSocketService(callbacks), handlers);
        try {
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();

            expect(groupCleanupInputs).toEqual([CLOSE_FACTS]);
            expect(scheduled).toHaveLength(1);
        }
        finally {
            errors.mockRestore();
        }
    });

    it('clamps close capture time to each monotonic websocket generation start', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const captured: number[] = [];
        const handlers = {
            now: () => 900,
            enqueueClientSessionDisconnect: vi.fn((input: RallarWsLifecycleCloseInput) => {
                captured.push(input.disconnectedAtEpochMs);
                return Promise.resolve();
            }),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: readHoldsLiveLease,
            retry: retryConfig()
        };
        initWsLifecycle(createLifecycleSocketService(callbacks), handlers);

        closeLifecycleSocket(callbacks, 'generation-a', 1_000);
        await flushLifecycle();
        closeLifecycleSocket(callbacks, 'generation-b', 1_001);
        await flushLifecycle();

        expect(captured).toEqual([1_000, 1_001]);
    });
});

interface RecordingLifecycleInput {
    readonly readHoldsLease: () => Promise<boolean>;
    readonly scheduled: Array<() => Promise<void>>;
    readonly clientDisconnectFails: boolean;
}

interface RecordedCloseEffects {
    readonly clientDisconnects: RallarWsLifecycleCloseInput[];
    readonly groupCleanups: RallarWsLifecycleCloseInput[];
    readonly released: RallarWsLifecycleCloseInput[];
}

interface RecordingLifecycle {
    readonly callbacks: Map<string, WebSocketServerCallbacks>;
    readonly runtime: RallarWsLifecycleRuntime;
    readonly effects: RecordedCloseEffects;
}

/** A lifecycle whose enqueue and release ports record each close they are given. */
function startRecordingLifecycle(input: RecordingLifecycleInput): RecordingLifecycle {
    const callbacks = new Map<string, WebSocketServerCallbacks>();
    const effects: RecordedCloseEffects = { clientDisconnects: [], groupCleanups: [], released: [] };
    const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), {
        now: () => 2_000,
        enqueueClientSessionDisconnect: (close) => {
            effects.clientDisconnects.push(close);
            return input.clientDisconnectFails
                ? Promise.reject(new Error('client enqueue failed'))
                : Promise.resolve();
        },
        enqueueGroupSessionCleanup: (close) => {
            effects.groupCleanups.push(close);
            return Promise.resolve();
        },
        hasCloseFacts: () => true,
        releaseCloseFacts: (close) => {
            effects.released.push(close);
        },
        readHoldsLease: input.readHoldsLease,
        retry: retryConfig(input.scheduled)
    });
    return { callbacks, runtime, effects };
}

/** Answers successive own-lease reads in order; an `Error` answer rejects that read. */
function answerLeaseReads(...answers: ReadonlyArray<boolean | Error>): () => Promise<boolean> {
    const remaining = [...answers];
    return () => {
        const answer = remaining.shift();
        if (answer === undefined) {
            throw new Error('the lifecycle read its own lease more often than the test answers');
        }
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    };
}

function createLifecycleSocketService(
    callbacks: Map<string, WebSocketServerCallbacks>
): RallarWsLifecycleSocketService {
    return {
        socket: {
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
    callbacks.get('handle-ws-lifecycle')?.onClose?.(connection, new CloseEvent('close'));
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
