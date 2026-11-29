import type { WebSocketServerCallbacks } from '@shared/websocket/json-web-socket-server.ts';

export interface RallarWsLifecycleCloseInput {
    readonly sessionId: string;
    readonly generationId: string;
    readonly generationStartedAtEpochMs: number;
    readonly disconnectedAtEpochMs: number;
    readonly reason: string;
}

export interface RallarWsLifecycleRetryConfig {
    readonly delaysMs: readonly number[];
    schedule(delayMs: number, retry: () => Promise<void>): () => void;
}

export interface RallarWsLifecycleHandlers {
    now(): number;
    /**
     * Enqueued only once the group cleanup is stored: the disconnect releases the holder record, the only trigger a
     * surviving process has to close the session, so a failed cleanup must leave the record in place.
     */
    enqueueClientSessionDisconnect(input: RallarWsLifecycleCloseInput): Promise<void>;
    enqueueGroupSessionCleanup(input: RallarWsLifecycleCloseInput): Promise<void>;
    hasCloseFacts(input: RallarWsLifecycleCloseInput): boolean;
    releaseCloseFacts(input: RallarWsLifecycleCloseInput): void;
    /**
     * Whether this process still holds the liveness lease its sockets' records name, read once per close attempt
     * before any enqueue. A process that lost it enqueues nothing: a surviving process closes those sockets instead.
     * A rejection is retried on `retry` like a failed enqueue.
     */
    readHoldsLease(): Promise<boolean>;
    readonly retry: RallarWsLifecycleRetryConfig;
}

export interface RallarWsLifecycleRuntime {
    getPendingCloseCount(): number;
    retryPending(): Promise<void>;
    stop(): Promise<void>;
}

export interface RallarWsLifecycleSocketService {
    readonly socket: RallarWsLifecycleSocket;
}

export interface RallarWsLifecycleSocket {
    onWebsocketCallbacksDo(id: string, callbacks: WebSocketServerCallbacks): void;
    removeWebsocketCallbackById(id: string): boolean;
}

interface PendingClose {
    readonly input: RallarWsLifecycleCloseInput;
    readonly attempts: number;
    readonly cancelScheduledRetry: (() => void) | null;
    readonly token: object;
}

const WS_LIFECYCLE_CALLBACK_ID = 'handle-ws-lifecycle';

export function initWsLifecycle(
    wsQBoxServerService: RallarWsLifecycleSocketService,
    handlers: RallarWsLifecycleHandlers
): RallarWsLifecycleRuntime {
    return new WsLifecycleCloseRuntime(wsQBoxServerService, handlers);
}

class WsLifecycleCloseRuntime implements RallarWsLifecycleRuntime {
    private readonly wsQBoxServerService: RallarWsLifecycleSocketService;
    private readonly handlers: RallarWsLifecycleHandlers;
    private readonly pending = new Map<string, PendingClose>();
    private stopped = false;
    private readonly closeWrites = new Set<Promise<void>>();

    constructor(
        wsQBoxServerService: RallarWsLifecycleSocketService,
        handlers: RallarWsLifecycleHandlers
    ) {
        this.wsQBoxServerService = wsQBoxServerService;
        this.handlers = handlers;
        validateRetryConfig(handlers.retry);
        wsQBoxServerService.socket.onWebsocketCallbacksDo(WS_LIFECYCLE_CALLBACK_ID, {
            onClose: (socket) => {
                console.log(`Websocket client disconnected: ${socket.id}`);
                this.observeClose({
                    sessionId: socket.id,
                    generationId: socket.generationId,
                    generationStartedAtEpochMs: socket.generationStartedAtEpochMs,
                    disconnectedAtEpochMs: Math.max(
                        handlers.now(),
                        socket.generationStartedAtEpochMs
                    ),
                    reason: 'socket-closed'
                });
            }
        });
    }

    getPendingCloseCount(): number {
        return this.pending.size;
    }

    async retryPending(): Promise<void> {
        await Promise.all([...this.pending.values()].map(async (entry) => {
            entry.cancelScheduledRetry?.();
            await this.startCloseWrite(entry.input, entry.token);
        }));
    }

    async stop(): Promise<void> {
        this.stopped = true;
        // A close waiting for a scheduled retry is dropped; one in flight is joined below: it finishes its lease read
        // and the enqueues that follow, then releases its facts itself.
        for (const entry of [...this.pending.values()].filter(isWaitingForRetry)) {
            this.release(entry.input);
        }
        this.wsQBoxServerService.socket.removeWebsocketCallbackById(WS_LIFECYCLE_CALLBACK_ID);
        const outcomes = await Promise.allSettled([...this.closeWrites]);
        const failures = outcomes.filter((outcome) => outcome.status === 'rejected');
        if (failures.length > 0) {
            throw new AggregateError(
                failures.map((failure) => failure.reason),
                'WebSocket close work failed during shutdown'
            );
        }
    }

    private observeClose(input: RallarWsLifecycleCloseInput): void {
        // A newer generation supersedes an older close only while that one waits for a scheduled retry. One in flight
        // finishes: its disconnect is what releases its own holder record.
        for (const existing of [...this.pending.values()]) {
            if (
                existing.input.sessionId === input.sessionId &&
                compareGeneration(existing.input, input) < 0 &&
                isWaitingForRetry(existing)
            ) {
                this.release(existing.input);
            }
        }
        const existing = this.pending.get(closeKey(input));
        if (existing || this.hasNewerGeneration(input)) {
            if (!existing) {
                this.handlers.releaseCloseFacts(input);
            }
            return;
        }
        const entry: PendingClose = {
            input,
            attempts: 0,
            cancelScheduledRetry: null,
            token: {}
        };
        this.pending.set(closeKey(input), entry);
        void this.startCloseWrite(input, entry.token);
    }

    private hasNewerGeneration(input: RallarWsLifecycleCloseInput): boolean {
        return [...this.pending.values()].some((candidate) =>
            candidate.input.sessionId === input.sessionId &&
            compareGeneration(candidate.input, input) > 0
        );
    }

    private startCloseWrite(input: RallarWsLifecycleCloseInput, token: object): Promise<void> {
        const completion = this.writeClose(input, token);
        this.closeWrites.add(completion);
        void completion.then(
            () => this.closeWrites.delete(completion),
            () => this.closeWrites.delete(completion)
        );
        return completion;
    }

    private async writeClose(
        input: RallarWsLifecycleCloseInput,
        token: object
    ): Promise<void> {
        const current = this.getCurrentClose(input, token);
        if (this.stopped || !current) {
            return;
        }
        const attempted: PendingClose = {
            input,
            attempts: current.attempts + 1,
            cancelScheduledRetry: null,
            token
        };
        this.pending.set(closeKey(input), attempted);
        try {
            const holdsLease = await this.handlers.readHoldsLease();
            if (!this.getCurrentClose(input, token)) {
                return;
            }
            if (!holdsLease) {
                this.release(input);
                return;
            }
            await this.handlers.enqueueGroupSessionCleanup(input);
            await this.handlers.enqueueClientSessionDisconnect(input);
            this.release(input);
        }
        catch (error) {
            console.error('WebSocket lifecycle close attempt failed:', error);
            this.schedule(attempted);
        }
    }

    private schedule(entry: PendingClose): void {
        if (!this.getCurrentClose(entry.input, entry.token)) {
            return;
        }
        if (this.stopped) {
            this.release(entry.input);
            return;
        }
        const delayIndex = Math.min(
            entry.attempts - 1,
            this.handlers.retry.delaysMs.length - 1
        );
        const cancelScheduledRetry = this.handlers.retry.schedule(
            this.handlers.retry.delaysMs[delayIndex]!,
            async () => await this.startCloseWrite(entry.input, entry.token)
        );
        this.pending.set(closeKey(entry.input), { ...entry, cancelScheduledRetry });
    }

    /** The pending close this attempt still owns, or none once it was released, superseded, or lost its facts. */
    private getCurrentClose(input: RallarWsLifecycleCloseInput, token: object): PendingClose | undefined {
        const current = this.pending.get(closeKey(input));
        return current?.token === token && this.handlers.hasCloseFacts(input)
            ? current
            : undefined;
    }

    private release(input: RallarWsLifecycleCloseInput): void {
        const existing = this.pending.get(closeKey(input));
        existing?.cancelScheduledRetry?.();
        this.pending.delete(closeKey(input));
        this.handlers.releaseCloseFacts(input);
    }
}

export function scheduleWsLifecycleRetry(
    delayMs: number,
    retry: () => Promise<void>
): () => void {
    const timer = setTimeout(() => void retry(), delayMs);
    return () => clearTimeout(timer);
}

function validateRetryConfig(config: RallarWsLifecycleRetryConfig): void {
    if (
        config.delaysMs.length === 0 ||
        config.delaysMs.some((delayMs) => !Number.isSafeInteger(delayMs) || delayMs < 1)
    ) {
        throw new TypeError('WebSocket lifecycle retry delays are invalid');
    }
}

function compareGeneration(
    left: Pick<RallarWsLifecycleCloseInput, 'generationStartedAtEpochMs' | 'generationId'>,
    right: Pick<RallarWsLifecycleCloseInput, 'generationStartedAtEpochMs' | 'generationId'>
): number {
    return left.generationStartedAtEpochMs - right.generationStartedAtEpochMs ||
        left.generationId.localeCompare(right.generationId);
}

/** A close with a scheduled retry has no attempt running; one without is in flight from its first attempt on. */
function isWaitingForRetry(close: PendingClose): boolean {
    return close.cancelScheduledRetry !== null;
}

function closeKey(input: RallarWsLifecycleCloseInput): string {
    return [input.sessionId, input.generationId].map(encodeURIComponent).join(':');
}
