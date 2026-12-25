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
    type RallarWsLifecycleRuntime
} from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toKeyAsString, toResourceEntryWithKey } from '@shared/queuebox/ResourceEntry.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer, type ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { readHoldsLiveLease } from './test-support/read-holds-live-lease.ts';

describe('real websocket close lifecycle retry ownership', () => {
    it('retries an old in-flight close that fails after a newer generation succeeds', async () => {
        const server = new JsonWebSocketServer();
        const oldSocket = new CloseSocket();
        const newSocket = new CloseSocket();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: server,
            name: 'server-1'
        });
        onTestFinished(() => service.dispose());
        const oldFailure = Promise.withResolvers<void>();
        const oldStarted = Promise.withResolvers<void>();
        const trusted = new Set(['session-1:generation-old', 'session-1:generation-new']);
        const scheduled: Array<() => Promise<void>> = [];
        const disconnected: string[] = [];
        const oldDisconnectStores = [() => oldFailure.promise];
        const unhandled: Error[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(toError(reason));
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        process.on('unhandledRejection', onUnhandled);

        try {
            const runtime = initWsLifecycle(service, {
                stoppedSocketCloseDelayMs: 20_000,
                now: () => 1_100,
                enqueueClientSessionDisconnect: async (input) => {
                    if (input.generationId === 'generation-old') {
                        oldStarted.resolve();
                        await (oldDisconnectStores.shift() ?? (() => Promise.resolve()))();
                    }
                    disconnected.push(input.generationId);
                },
                enqueueGroupSessionCleanup: () => Promise.resolve(),
                hasCloseFacts: (input) => trusted.has(closeKey(input)),
                releaseCloseFacts: (input) => trusted.delete(closeKey(input)),
                readHoldsLease: readHoldsLiveLease,
                onFirstCloseDroppedWithoutLease: () => undefined,
                retry: {
                    delaysMs: [1, 2, 4],
                    schedule: (_delayMs, retry) => {
                        scheduled.push(retry);
                        return () => {
                            const index = scheduled.indexOf(retry);
                            if (index >= 0) {
                                scheduled.splice(index, 1);
                            }
                        };
                    }
                }
            });
            onTestFinished(() => runtime.stop());
            attachTestWebSocket(
                server,
                server.createConnectionContext(
                    { id: 'session-1', socket: oldSocket, generationId: 'generation-old', observedAtEpochMs: 1_000 }
                )
            );
            oldSocket.dispatchClose();
            await oldStarted.promise;

            attachTestWebSocket(
                server,
                server.createConnectionContext(
                    { id: 'session-1', socket: newSocket, generationId: 'generation-new', observedAtEpochMs: 1_001 }
                )
            );
            newSocket.dispatchClose();
            await flushAsyncEvents();
            expect(disconnected).toEqual(['generation-new']);
            expect(trusted).toEqual(new Set(['session-1:generation-old']));

            oldFailure.reject(new Error('late old failure'));
            await flushAsyncEvents();

            expect(runtime.getPendingCloseCount()).toBe(1);
            expect(scheduled).toHaveLength(1);
            expect(trusted).toEqual(new Set(['session-1:generation-old']));

            await scheduled.shift()?.();
            await flushAsyncEvents();

            expect(unhandled).toEqual([]);
            expect(disconnected).toEqual(['generation-new', 'generation-old']);
            expect(runtime.getPendingCloseCount()).toBe(0);
            expect(scheduled).toEqual([]);
            expect(trusted).toEqual(new Set());
        }
        finally {
            process.off('unhandledRejection', onUnhandled);
            consoleError.mockRestore();
        }
    });

    it('retains trusted facts after storage failure and retries without an unhandled rejection', async () => {
        const server = new JsonWebSocketServer();
        const socket = new CloseSocket();
        const connection = server.createConnectionContext(
            { id: 'session-1', socket: socket, generationId: 'generation-1', observedAtEpochMs: 1_000 }
        );
        const durableRows = new InMemoryQueueBox(new Map());
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: server,
            name: 'server-1'
        });
        onTestFinished(() => service.dispose());
        const trusted = new Set([closeKey(connection)]);
        const scheduled: Array<() => Promise<void>> = [];
        let clientAttempts = 0;
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const unhandled: Error[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(toError(reason));
        process.on('unhandledRejection', onUnhandled);

        try {
            const runtime = initWsLifecycle(service, {
                stoppedSocketCloseDelayMs: 20_000,
                now: () => 1_001,
                enqueueClientSessionDisconnect: (input) => {
                    expect(trusted.has(closeKey(input))).toBe(true);
                    clientAttempts += 1;
                    if (clientAttempts === 1) {
                        return Promise.reject(new Error('storage unavailable'));
                    }
                    return writeDurableRow(durableRows, 'client', input);
                },
                enqueueGroupSessionCleanup: (input) => {
                    expect(trusted.has(closeKey(input))).toBe(true);
                    return writeDurableRow(durableRows, 'group', input);
                },
                hasCloseFacts: (input) => trusted.has(closeKey(input)),
                releaseCloseFacts: (input) => {
                    trusted.delete(closeKey(input));
                },
                readHoldsLease: readHoldsLiveLease,
                onFirstCloseDroppedWithoutLease: () => undefined,
                retry: {
                    delaysMs: [1, 2, 4],
                    schedule: (_delayMs: number, retry: () => Promise<void>) => {
                        scheduled.push(retry);
                        return () => undefined;
                    }
                }
            });
            onTestFinished(() => runtime.stop());
            attachTestWebSocket(server, connection);

            socket.dispatchClose();
            await flushAsyncEvents();

            expect(unhandled).toEqual([]);
            expect(runtime.getPendingCloseCount()).toBe(1);
            expect(trusted).toEqual(new Set(['session-1:generation-1']));
            expect(scheduled).toHaveLength(1);
            expect(new Set((await durableRows.getAllKeys()).map(toKeyAsString))).toEqual(
                new Set(['APP_INBOX/group:session-1:generation-1/session-1'])
            );

            await scheduled.shift()?.();
            await flushAsyncEvents();

            expect(new Set((await durableRows.getAllKeys()).map(toKeyAsString))).toEqual(
                new Set([
                    'APP_INBOX/group:session-1:generation-1/session-1',
                    'APP_INBOX/client:session-1:generation-1/session-1'
                ])
            );
            expect(trusted).toEqual(new Set());
            expect(runtime.getPendingCloseCount()).toBe(0);
        }
        finally {
            process.off('unhandledRejection', onUnhandled);
            consoleError.mockRestore();
        }
    });

    it('runs lifecycle cleanup for a connection replaced by a newer generation', async () => {
        const server = new JsonWebSocketServer();
        const oldSocket = new CloseSocket();
        const newSocket = new CloseSocket();
        const closed: string[] = [];
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(new Map()),
            socket: server,
            name: 'server-1'
        });
        onTestFinished(() => service.dispose());
        const runtime = initWsLifecycle(service, {
            stoppedSocketCloseDelayMs: 20_000,
            now: () => 1_100,
            enqueueClientSessionDisconnect: (input) => {
                closed.push(`client:${input.generationId}`);
                return Promise.resolve();
            },
            enqueueGroupSessionCleanup: (input) => {
                closed.push(`group:${input.generationId}`);
                return Promise.resolve();
            },
            hasCloseFacts: () => true,
            releaseCloseFacts: () => undefined,
            readHoldsLease: readHoldsLiveLease,
            onFirstCloseDroppedWithoutLease: () => undefined,
            retry: {
                delaysMs: [1],
                schedule: () => () => undefined
            }
        });
        onTestFinished(() => runtime.stop());
        attachTestWebSocket(
            server,
            server.createConnectionContext(
                { id: 'session-1', socket: oldSocket, generationId: 'generation-old', observedAtEpochMs: 1_000 }
            )
        );

        attachTestWebSocket(
            server,
            server.createConnectionContext(
                { id: 'session-1', socket: newSocket, generationId: 'generation-new', observedAtEpochMs: 1_001 }
            )
        );
        await flushAsyncEvents();

        expect(closed).toEqual(['group:generation-old', 'client:generation-old']);
    });

    it('enqueues both closes of each socket its own stop closes, due only after the delay its players have to come back', async () => {
        const { server, runtime, enqueued, trusted, connect } = startStoppingLifecycle();
        connect('session-1');
        connect('session-2');

        server.stopAcceptingConnections(1001, 'server-shutting-down');
        await runtime.stop();

        expect(server.connections.size).toBe(0);
        expect(enqueued.toSorted()).toEqual([
            'client:session-1:generation-session-1 due 21100',
            'client:session-2:generation-session-2 due 21100',
            'group:session-1:generation-session-1 due 21100',
            'group:session-2:generation-session-2 due 21100'
        ]);
        expect(trusted).toEqual(new Set());
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('leaves the sockets it closes because it lost its lease to a surviving process', async () => {
        const { server, enqueued, trusted, connect } = startStoppingLifecycle({ readHoldsLease: async () => false });
        connect('session-1');

        server.stopAcceptingConnections(1012, 'rtc-topology-delivery-lease-lost');
        await flushAsyncEvents();

        expect(enqueued).toEqual([]);
        expect(trusted).toEqual(new Set());
    });

    it('enqueues the close of a page that left just before its process stopped at once', async () => {
        const { server, runtime, enqueued, connect } = startStoppingLifecycle();
        const leaving = connect('leaving');

        leaving.close();
        server.stopAcceptingConnections(1001, 'server-shutting-down');
        await runtime.stop();

        expect(enqueued).toEqual(['group:leaving:generation-leaving', 'client:leaving:generation-leaving']);
    });
});

interface StoppingLifecycle {
    readonly server: JsonWebSocketServer;
    readonly runtime: RallarWsLifecycleRuntime;
    readonly enqueued: readonly string[];
    /** The close facts still held, by session and generation. */
    readonly trusted: ReadonlySet<string>;
    readonly connect: (sessionId: string) => CloseSocket;
}

/** The lifecycle on a real socket server whose liveness lease is live, as it is while a process stops in order. */
function startStoppingLifecycle({ readHoldsLease = readHoldsLiveLease } = {}): StoppingLifecycle {
    const server = new JsonWebSocketServer();
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket: server,
        name: 'server-1'
    });
    onTestFinished(() => service.dispose());
    const enqueued: string[] = [];
    const trusted = new Set<string>();
    const runtime = initWsLifecycle(service, {
        stoppedSocketCloseDelayMs: 20_000,
        now: () => 1_100,
        enqueueClientSessionDisconnect: async (input) => void enqueued.push(`client:${toEnqueued(input)}`),
        enqueueGroupSessionCleanup: async (input) => void enqueued.push(`group:${toEnqueued(input)}`),
        hasCloseFacts: (input) => trusted.has(closeKey(input)),
        releaseCloseFacts: (input) => void trusted.delete(closeKey(input)),
        readHoldsLease,
        onFirstCloseDroppedWithoutLease: () => undefined,
        retry: { delaysMs: [1], schedule: () => () => undefined }
    });
    onTestFinished(() => runtime.stop());
    const connect = (sessionId: string): CloseSocket => {
        const socket = new CloseSocket();
        const connection = server.createConnectionContext(
            { id: sessionId, socket, generationId: `generation-${sessionId}`, observedAtEpochMs: 1_000 }
        );
        trusted.add(closeKey(connection));
        attachTestWebSocket(server, connection);
        return socket;
    };
    return { server, runtime, enqueued, trusted, connect };
}

function toEnqueued(input: RallarWsLifecycleCloseInput): string {
    return input.dueAtEpochMs === undefined ? closeKey(input) : `${closeKey(input)} due ${input.dueAtEpochMs}`;
}

function closeKey(
    input: Pick<ConnectionContext, 'id' | 'generationId'> | {
        sessionId: string;
        generationId: string;
    }
): string {
    const sessionId = 'id' in input ? input.id : input.sessionId;
    return `${sessionId}:${input.generationId}`;
}

async function writeDurableRow(
    queue: InMemoryQueueBox,
    kind: 'client' | 'group',
    input: {
        readonly sessionId: string;
        readonly generationId: string;
    }
): Promise<void> {
    await queue.enqueue(toResourceEntryWithKey(
        {
            topicId: 'APP_INBOX',
            resourceId: `${kind}:${closeKey(input)}`,
            contextId: input.sessionId
        },
        'APP_INBOX',
        { kind, ...input }
    ));
}

async function flushAsyncEvents(): Promise<void> {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

class CloseSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readonly url = 'ws://close-lifecycle-test';
    binaryType: BinaryType = 'blob';
    readyState: WebSocket['readyState'] = WebSocket.OPEN;
    onclose: WebSocket['onclose'] = null;
    onerror: WebSocket['onerror'] = null;
    onmessage: WebSocket['onmessage'] = null;
    onopen: WebSocket['onopen'] = null;

    close(): void {
        this.readyState = WebSocket.CLOSED;
        this.dispatchClose();
    }

    send(): number {
        return 1;
    }

    dispatchClose(): void {
        this.dispatchEvent(new CloseEvent('close', { code: 1000, reason: 'closed' }));
    }
}
