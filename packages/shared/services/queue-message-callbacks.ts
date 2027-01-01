import type { ALMessage } from '../al-contracts/al-contract.ts';
import type { ALInboundMessageRuntime } from '../alm/inbound/al-inbound-message-runtime.ts';
import type { ALOutboundMessageRuntime } from '../alm/outbound/al-outbound-message-runtime.ts';
import type { StateScope } from '../api/state-types.ts';
import type { NonRetryableException } from '../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { ResourceInboxAttemptTelemetry } from '../queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import type { ResourceInboxHandlerOutcome } from '../queuebox/resource-inbox/resource-inbox-handler-outcome.ts';
import type { ResourceEntry } from '../queuebox/ResourceEntry.ts';
import type { JsonWebSocketClient } from '../websocket/json-web-socket-client.ts';
import type { JsonWebSocketServer } from '../websocket/json-web-socket-server.ts';

export interface OnOutboxWebSocketMessageCallback {
    onMessage: (
        entry: ResourceEntry,
        client: JsonWebSocketClient,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ) => Promise<void>;
}

export interface OnWebSocketServerMessageCallback<T> {
    onMessage: (value: T, entry: ResourceEntry, context: WebSocketServerMessageContext) => Promise<void>;
}

/**
 * Takes a client's authorized message straight from its arrival, in the scope its sender authenticated in. The message
 * is in no store: what this does not deliver is gone. The frame stays in flight until the promise settles.
 */
export interface OnDirectWebSocketServerMessageCallback {
    onMessage: (message: ALMessage, scope: StateScope) => Promise<void>;
}

export interface WebSocketServerMessageContext {
    readonly server: JsonWebSocketServer;
    readonly source: ALInboundMessageRuntime.Source;
}

export interface OnMessageCallback {
    onMessage: (message: ALMessage, entry: ResourceEntry) => Promise<void>;
}

export interface OnInboxMessageCallback {
    onMessage: (message: ALMessage, entry: ResourceEntry) => Promise<void>;
}

/** An inbox consumer of some messages alone: one it does not take waits, unconfirmed, for a consumer that does. */
export interface SelectiveInboxMessageCallback extends OnInboxMessageCallback {
    /** Absent for a consumer of every message. */
    takes?: (message: ALMessage) => boolean;
}

/** Takes a message in the turn it arrived. It is in no store and is not handed on again, whatever this answers. */
export interface OnDirectWebSocketClientMessageCallback {
    onMessage: (message: ALMessage) => Promise<void>;
}

export interface OnQueuedMessageCallback {
    onMessage: (
        message: ALMessage,
        entry: ResourceEntry,
        attemptTelemetry: ResourceInboxAttemptTelemetry
    ) => Promise<void | ResourceInboxHandlerOutcome>;
}

export interface OnRejectedQueuedMessageCallback {
    onRejectedMessage: (
        entry: ResourceEntry,
        attemptTelemetry: ResourceInboxAttemptTelemetry,
        error: NonRetryableException
    ) => Promise<ResourceEntry>;
}
