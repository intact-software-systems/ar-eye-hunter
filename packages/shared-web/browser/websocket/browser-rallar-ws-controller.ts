import { normalizeWaitTimeoutMs } from '@shared-web/browser/connection/normalize-wait-timeout-ms.ts';
import { waitForSettledRead } from '@shared-web/browser/connection/wait-for-settled-read.ts';
import { notifyListener } from '@shared-web/browser/messages/rallar-listener-delivery.ts';
import type { ApiMiddleware, RallarConnectStatus } from '@shared-web/browser/rallar-connection-facade.ts';
import type {
    RallarWsFacade,
    RallarWsLifecycleKind,
    RallarWsLifecycleListener,
    RallarWsStatus,
    RallarWsStatusListener,
    RallarWsWaitForOpenResult
} from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarWaitForOpenOptions, RallarWaitForOpenStatus } from '@shared-web/browser/rallar-rtc-facade.ts';
import type { RallarOnChangeOptions, RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import {
    RECONNECT_EXHAUSTED_REASON,
    SERVER_CLOCK_ENDED_REASON_PREFIX,
    type RallarConnectionEnd
} from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';
import type { WebSocketClientCallbacks } from '@shared/websocket/json-web-socket-client.ts';

const RALLAR_WS_STATUS_CALLBACK_ID = 'rallar:ws:status';

interface RallarWsStatusSubscription {
    readonly listener: RallarWsStatusListener;
    readonly options: RallarOnChangeOptions;
}

interface RallarWsLifecycleSubscription {
    readonly listener: RallarWsLifecycleListener;
    readonly options: RallarOnChangeOptions;
}

interface RallarWsLifecycleEventDetails {
    readonly code?: number;
    readonly reason?: string;
    readonly wasClean?: boolean;
    readonly eventType?: string;
    readonly intentional?: boolean;
}

export interface RallarWsController {
    readonly facade: RallarWsFacade;
    attach(ctx?: ApiMiddleware): void;
    connected(): void;
    detach(ctx?: ApiMiddleware): void;
    disconnected(end: RallarConnectionEnd): void;
}

export namespace BrowserRallarWsController {
    export interface Input {
        readMiddleware(): ApiMiddleware | undefined;
        readSession(): AuthSession | undefined;
        readConnectState(): RallarConnectStatus;
    }
}

export class BrowserRallarWsController implements RallarWsController {
    private readonly wsStatusListeners = new Set<RallarWsStatusSubscription>();
    private readonly wsLifecycleListeners = new Set<RallarWsLifecycleSubscription>();

    private readonly options: BrowserRallarWsController.Input;

    constructor(options: BrowserRallarWsController.Input) {
        this.options = options;
    }

    readonly facade: RallarWsFacade = {
        status: (): RallarWsStatus => this.toWsStatus(),
        onStatus: (
            listener: RallarWsStatusListener,
            options: RallarOnChangeOptions = {}
        ): RallarUnsubscribe => {
            const subscription: RallarWsStatusSubscription = { listener, options };
            this.wsStatusListeners.add(subscription);
            this.registerWsStatusCallbacks();
            if (options.emitCurrent ?? true) {
                notifyListener(listener, this.toWsStatus());
            }
            return () => {
                this.wsStatusListeners.delete(subscription);
                this.unregisterWsStatusCallbacksIfUnused();
            };
        },
        onLifecycle: (
            listener: RallarWsLifecycleListener,
            options: RallarOnChangeOptions = {}
        ): RallarUnsubscribe => {
            const subscription: RallarWsLifecycleSubscription = {
                listener,
                options
            };
            this.wsLifecycleListeners.add(subscription);
            this.registerWsStatusCallbacks();
            if (options.emitCurrent ?? true) {
                this.notifyWsLifecycleSubscription(subscription, 'snapshot');
            }
            return () => {
                this.wsLifecycleListeners.delete(subscription);
                this.unregisterWsStatusCallbacksIfUnused();
            };
        },
        waitForOpen: async (
            options: RallarWaitForOpenOptions = {}
        ): Promise<RallarWsWaitForOpenResult> => await this.waitForWsOpen(options)
    };

    attach(ctx = this.options.readMiddleware()): void {
        this.registerWsStatusCallbacks(ctx);
    }

    connected(): void {
        this.emitWsLifecycle('connected');
    }

    detach(ctx = this.options.readMiddleware()): void {
        this.unregisterWsStatusCallbacks(ctx);
    }

    disconnected(end: RallarConnectionEnd): void {
        this.emitWsLifecycle('disconnected', {
            code: 1000,
            reason: toDisconnectedReason(end),
            intentional: true
        });
    }

    private toWsStatus(): RallarWsStatus {
        const ctx = this.options.readMiddleware();
        if (!ctx) {
            return {
                sessionId: this.options.readSession()?.sessionId,
                connectState: this.options.readConnectState(),
                readyState: 'missing',
                isOpen: false,
                reconnecting: false,
                reconnectEnabled: false,
                reconnectAttempts: 0,
                maxReconnectAttempts: 0,
                reconnectExhausted: false
            };
        }

        const health = ctx.middleware.webSocketQueueBox.readHealth();
        return {
            sessionId: health.sessionId,
            url: toPublicWsStatusUrl(health.url),
            connectState: this.options.readConnectState(),
            readyState: health.readyState,
            readyStateCode: health.readyStateCode,
            isOpen: health.isOpen,
            reconnecting: health.reconnecting,
            reconnectEnabled: health.reconnectEnabled,
            reconnectAttempts: health.reconnectAttempts,
            maxReconnectAttempts: health.maxReconnectAttempts,
            reconnectExhausted: health.reconnectExhausted
        };
    }

    private waitForWsOpen(
        options: RallarWaitForOpenOptions = {}
    ): Promise<RallarWsWaitForOpenResult> {
        const current = this.toWsStatus();
        const immediate = this.readImmediateWaitResult(current, options);
        if (immediate) {
            return Promise.resolve(immediate);
        }
        return this.waitForWsLifecycle(current, options);
    }

    private readImmediateWaitResult(
        current: RallarWsStatus,
        options: RallarWaitForOpenOptions
    ): RallarWsWaitForOpenResult | undefined {
        if (current.isOpen) {
            return toWsWaitForOpenResult('open', current);
        }
        if (options.signal?.aborted) {
            return toWsWaitForOpenResult('aborted', current);
        }
        if (!this.options.readMiddleware()) {
            return toWsWaitForOpenResult('not-connected', current);
        }
        if (isTerminalClosedWsStatus(current)) {
            return toWsWaitForOpenResult('closed', current);
        }
        const timeoutMs = normalizeWaitTimeoutMs(options.timeoutMs);
        if (timeoutMs <= 0) {
            return toWsWaitForOpenResult('timeout', current);
        }
        return undefined;
    }

    private async waitForWsLifecycle(
        current: RallarWsStatus,
        options: RallarWaitForOpenOptions
    ): Promise<RallarWsWaitForOpenResult> {
        let latest = current;
        return await waitForSettledRead<RallarWsWaitForOpenResult>({
            readResult: () => toWsWaitForOpenResult(toWsLifecycleWaitStatus(latest), latest),
            isSettled: (result) => result.status === 'open' || result.status === 'closed',
            subscribe: (listener) =>
                this.facade.onStatus(
                    (status) => {
                        latest = status;
                        return listener();
                    },
                    { emitCurrent: false }
                ),
            signal: options.signal,
            timeoutMs: normalizeWaitTimeoutMs(options.timeoutMs),
            toTimedOut: () => toWsWaitForOpenResult('timeout', latest),
            toAborted: () => toWsWaitForOpenResult('aborted', latest)
        });
    }

    private registerWsStatusCallbacks(
        ctx: ApiMiddleware | undefined = this.options.readMiddleware()
    ): void {
        if (!ctx || !this.hasWsStatusSubscriptions()) {
            return;
        }

        ctx.middleware.webSocketQueueBox.socket.onWebsocketCallbacksDo(
            RALLAR_WS_STATUS_CALLBACK_ID,
            this.toWsLifecycleCallbacks()
        );
    }

    private toWsLifecycleCallbacks(): WebSocketClientCallbacks {
        return {
            onOpen: (event) => {
                this.emitWsLifecycle('open', {
                    eventType: event.type
                });
            },
            onClose: (event) => {
                this.emitWsLifecycle('close', {
                    code: event.code,
                    reason: event.reason,
                    wasClean: event.wasClean,
                    eventType: event.type,
                    intentional: false
                });
            },
            onError: (event) => {
                this.emitWsLifecycle('error', {
                    eventType: event.type,
                    intentional: false
                });
            }
        };
    }

    private unregisterWsStatusCallbacksIfUnused(): void {
        if (this.hasWsStatusSubscriptions()) {
            return;
        }

        this.unregisterWsStatusCallbacks();
    }

    private unregisterWsStatusCallbacks(
        ctx: ApiMiddleware | undefined = this.options.readMiddleware()
    ): void {
        ctx?.middleware.webSocketQueueBox.socket.removeWebsocketCallbackById(
            RALLAR_WS_STATUS_CALLBACK_ID
        );
    }

    private hasWsStatusSubscriptions(): boolean {
        return this.wsStatusListeners.size > 0 ||
            this.wsLifecycleListeners.size > 0;
    }

    private emitWsLifecycle(
        kind: RallarWsLifecycleKind,
        input: RallarWsLifecycleEventDetails = {}
    ): void {
        this.emitWsStatus();
        for (const subscription of this.wsLifecycleListeners) {
            this.notifyWsLifecycleSubscription(subscription, kind, input);
        }
    }

    private emitWsStatus(): void {
        for (const subscription of this.wsStatusListeners) {
            notifyListener(subscription.listener, this.toWsStatus());
        }
    }

    private notifyWsLifecycleSubscription(
        subscription: RallarWsLifecycleSubscription,
        kind: RallarWsLifecycleKind,
        input: RallarWsLifecycleEventDetails = {}
    ): void {
        notifyListener(subscription.listener, {
            kind,
            atEpochMs: Date.now(),
            status: this.toWsStatus(),
            code: input.code,
            reason: input.reason,
            wasClean: input.wasClean,
            eventType: input.eventType,
            intentional: input.intentional
        });
    }
}

function isTerminalClosedWsStatus(status: RallarWsStatus): boolean {
    return (status.readyState === 'closing' || status.readyState === 'closed') &&
        !status.reconnecting &&
        !status.reconnectEnabled;
}

/** `open` and `closed` settle a wait; anything else is still pending. */
function toWsLifecycleWaitStatus(status: RallarWsStatus): RallarWaitForOpenStatus {
    if (status.isOpen) {
        return 'open';
    }
    return isTerminalClosedWsStatus(status) ? 'closed' : 'timeout';
}

function toPublicWsStatusUrl(url: string | undefined): string | undefined {
    if (!url) {
        return url;
    }

    try {
        const parsed = new URL(url);
        parsed.search = '';
        parsed.hash = '';
        return parsed.toString();
    }
    catch {
        return url.split(/[?#]/, 1)[0];
    }
}

function toWsWaitForOpenResult(
    status: RallarWaitForOpenStatus,
    wsStatus: RallarWsStatus
): RallarWsWaitForOpenResult {
    return {
        transport: 'ws',
        status,
        wsStatus
    };
}

function toDisconnectedReason(end: RallarConnectionEnd): string {
    switch (end.kind) {
        case 'disconnect':
            return 'rallar-disconnect';
        case 'server-clock-ended':
            return `${SERVER_CLOCK_ENDED_REASON_PREFIX}${end.reason}`;
        case 'connection-replaced':
            return CONNECTION_REPLACED_CLOSE.reason;
        case 'reconnect-exhausted':
            return RECONNECT_EXHAUSTED_REASON;
    }
}
