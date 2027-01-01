import type { ALMessage } from '../al-contracts/al-contract.ts';
import { parseALWireText, SLIM_FORM_MARKER } from '../al-contracts/wire-form/parse-al-wire-text.ts';
import { toALSlimWireText } from '../al-contracts/wire-form/to-al-slim-wire-text.ts';
import { validateJsonMessageSize, type JsonMessageRejection } from '../api/json-message-validation.ts';
import { computeUtf8ByteLength } from '../encoding/compute-utf8-byte-length.ts';
import { ExpectedConnectionHolds } from './expected-connection-holds.ts';
import { CONNECTION_REPLACED_CLOSE, REPLACEMENT_NOT_OPEN_CLOSE } from './is-connection-replaced-close.ts';

export interface WebSocketServerCallbacks {
    onConnection?: (ctx: ConnectionContext) => void;
    onClose?: (ctx: ConnectionContext, ev: CloseEvent) => void | Promise<void>;

    /**
     * Called when a message callback decodes non-JSON text (JSON.parse fails).
     * You can omit this if you want to ignore parse errors.
     */
    onParseError?: (ctx: ConnectionContext, rawText: string, error: unknown) => void;

    /** Called once per frame a socket wrote or queued, whichever delivery path sent it. */
    onFrameSent?: (frame: JsonWebSocketServer.SentFrame) => void;
}

export interface WebSocketServerOnMessageCallback {
    /** A larger message does not reach the callback. */
    readonly maxMessageBytes?: number;
    /** `decode` parses the message on its first call, for every callback: a message nobody decodes is never parsed. */
    onMessage: (ctx: ConnectionContext, decode: () => unknown, ev: MessageEvent) => Promise<void>;
}

/** What the server needs of a message to send it: any AL message has it. */
export interface TopicWebSocketMessage {
    readonly route: { readonly topicId: string; };
}

export interface JsonWebSocketFrame {
    readonly text: string;
    readonly sentFrame: JsonWebSocketServer.SentFrame;
}

/** The message as JSON, which every page reads. */
export interface EncodedJsonWebSocketMessage extends JsonWebSocketFrame {
    /** The message in the slim form, written at the first call, for the connections that read it. */
    readonly toSlim: () => JsonWebSocketFrame;
}

export namespace ConnectionContext {
    /**
     * The server side of one socket as the runtime boundary (Bun's `ServerWebSocket`) exposes it. `send` returns
     * Bun's status: the bytes written, `-1` when the frame is queued behind backpressure (it is still sent), or `0`
     * when the socket dropped the frame.
     */
    export interface Socket {
        readonly readyState: number;
        /** An audience restriction applied before a native send or a retry is recorded. */
        acceptsOutbound?(text: string): boolean;
        /**
         * A sender restriction on decoded messages. `JsonWebSocketServer` does not ask it: `WsQueueBoxServerSocketIngress`
         * asks it before any authority decides the message, and any other `onMessageDo` callback must ask it itself.
         */
        acceptsInbound?(message: ALMessage): Promise<boolean>;
        send(text: string): number;
        close(code?: number, reason?: string): void;
    }

    export interface Input {
        readonly id: string;
        readonly socket: Socket;
        readonly generationId?: string;
        readonly generationStartedAtEpochMs?: number;
    }
}

/** Bun's `send` status for a frame the socket dropped instead of writing or queueing. */
export const DROPPED_FRAME = 0;

/** A frame the socket refused: the send fails exactly as a throwing native send does. */
export class JsonWebSocketDroppedFrameError extends Error {
    override readonly name = 'JsonWebSocketDroppedFrameError';
    readonly connectionId: string;

    constructor(connectionId: string) {
        super(`JsonWebSocketServer: the socket dropped the frame for ${connectionId}`);
        this.connectionId = connectionId;
    }
}

export class ConnectionContext {
    public readonly id: string;
    public readonly socket: ConnectionContext.Socket;
    public readonly generationId: string;
    public readonly generationStartedAtEpochMs: number;
    /** When this process took the socket, which its generation's start precedes by the connect's commit. */
    public readonly createdAtEpochMs = Date.now();
    /** Whether its page reads the slim form of a message: a page that writes it does. */
    public readsSlimForm = false;

    constructor(input: ConnectionContext.Input) {
        this.id = input.id;
        this.socket = input.socket;
        this.generationId = input.generationId ?? crypto.randomUUID();
        this.generationStartedAtEpochMs = input.generationStartedAtEpochMs ?? Date.now();
    }

    get isOpen(): boolean {
        return this.socket.readyState === WebSocket.OPEN;
    }
}

export namespace JsonWebSocketServer {
    /** Private caller-owned capture buffer; the native boundary never invokes a diagnostic sink. */
    export interface SendEvidence {
        nativeCall: 'not-called' | 'invoked' | 'returned';
    }

    export interface SentFrame {
        /** The message's topic, or the name of a frame that is no AL message, such as a clock reply. */
        readonly topicId: string;
        /** The UTF-8 bytes of the frame's text, before compression and without the frame header. */
        readonly byteLength: number;
    }

    export interface CreateConnectionInput extends MintGenerationInput {
        readonly id: string;
        readonly socket: ConnectionContext.Socket;
    }

    export interface MintGenerationInput {
        readonly generationId?: string;
        readonly observedAtEpochMs?: number;
    }

    /** A newer connection of an id, registered here or held by another process. */
    export interface Replacement {
        readonly generationVersion: number;
        /** Whether its socket is open: only then may the page of the connection it replaces stay away. */
        readonly isOpen: boolean;
    }

    export interface ConnectionGeneration {
        readonly generationId: string;
        readonly generationStartedAtEpochMs: number;
    }
}

export class JsonWebSocketServer {
    private readonly webSocketServerCallbacks = new Map<string, WebSocketServerCallbacks>();
    private readonly onMessageCallbacks = new Map<string, WebSocketServerOnMessageCallback>();
    private lastGenerationStartedAtEpochMs = -1;
    /** The generation version each registered connection came with, by connection id. */
    private readonly generationVersions = new Map<string, number>();
    private refusal: { readonly code: number; readonly reason: string; } | undefined;

    public readonly connections = new Map<string, ConnectionContext>();
    public readonly expectedConnections = new ExpectedConnectionHolds({
        isOpen: (id) => this.connections.get(id)?.isOpen === true,
        nowEpochMs: Date.now
    });

    createConnectionContext(input: JsonWebSocketServer.CreateConnectionInput): ConnectionContext {
        return new ConnectionContext({
            id: input.id,
            socket: input.socket,
            ...this.mintConnectionGeneration(input)
        });
    }

    mintConnectionGeneration(
        input: JsonWebSocketServer.MintGenerationInput = {}
    ): JsonWebSocketServer.ConnectionGeneration {
        const generationId = input.generationId ?? crypto.randomUUID();
        const observedAtEpochMs = input.observedAtEpochMs ?? Date.now();
        if (!Number.isSafeInteger(observedAtEpochMs) || observedAtEpochMs < 0) {
            throw new TypeError('WebSocket generation start must be a non-negative safe integer');
        }
        if (this.lastGenerationStartedAtEpochMs === Number.MAX_SAFE_INTEGER) {
            throw new Error('WebSocket generation clock exhausted');
        }
        const generationStartedAtEpochMs = Math.max(
            observedAtEpochMs,
            this.lastGenerationStartedAtEpochMs + 1
        );
        this.lastGenerationStartedAtEpochMs = generationStartedAtEpochMs;
        return { generationId, generationStartedAtEpochMs };
    }

    // --------------------
    // Callback registry
    // --------------------

    onMessageDo(id: string, onMessage: WebSocketServerOnMessageCallback): this {
        this.onMessageCallbacks.set(id, onMessage);
        return this;
    }

    onWebsocketCallbacksDo(id: string, callbacks: WebSocketServerCallbacks): this {
        this.webSocketServerCallbacks.set(id, callbacks);
        return this;
    }

    removeWebsocketCallbackById(id: string): boolean {
        return this.webSocketServerCallbacks.delete(id);
    }

    removeOnMessageCallbackById(id: string): boolean {
        return this.onMessageCallbacks.delete(id);
    }

    // --------------------
    // Connection lifecycle, dispatched by the runtime boundary
    // --------------------

    get isAcceptingConnections(): boolean {
        return this.refusal === undefined;
    }

    /**
     * Shutdown: closes every connection and every socket that registers afterwards. A connect that committed while
     * the drain ran upgrades after this sweep, so registration itself must refuse it.
     */
    stopAcceptingConnections(code: number, reason: string): void {
        this.refusal = { code, reason };
        for (const ctx of this.connections.values()) {
            this.closeContext(ctx, code, reason);
        }
    }

    /** Whether the connection registered under this id is as new as this generation version, or newer. */
    private isOvertaken(id: string, generationVersion: number): boolean {
        const registered = this.generationVersions.get(id);
        return registered !== undefined && generationVersion <= registered;
    }

    /**
     * Keeps the newest connection of an id, whichever socket opens last: a greater `generationVersion` is newer.
     * The caller numbers the connections; a connection that is alone under its id may carry any number. Returns
     * false, after closing the socket, for a connection that is not newer than the registered one and once shutdown
     * has begun.
     */
    registerConnection(ctx: ConnectionContext, generationVersion: number): boolean {
        if (this.refusal !== undefined) {
            this.closeContext(ctx, this.refusal.code, this.refusal.reason);
            return false;
        }
        if (this.isOvertaken(ctx.id, generationVersion)) {
            this.closeContext(ctx, CONNECTION_REPLACED_CLOSE.code, CONNECTION_REPLACED_CLOSE.reason);
            return false;
        }
        const existing = this.connections.get(ctx.id);
        this.connections.set(ctx.id, ctx);
        this.generationVersions.set(ctx.id, generationVersion);
        if (existing) {
            this.closeContext(existing, CONNECTION_REPLACED_CLOSE.code, CONNECTION_REPLACED_CLOSE.reason);
        }
        return true;
    }

    /** Resolves to why a callback's size limit kept the message from it, once every callback has settled. */
    dispatchConnectionMessage(ctx: ConnectionContext, data: unknown): Promise<JsonMessageRejection | undefined> {
        return this.dispatchMessage(ctx, { data } as MessageEvent);
    }

    dispatchConnectionClose(ctx: ConnectionContext, code?: number, reason?: string): void {
        this.dispatchCloseEvent(ctx, { code, reason } as CloseEvent);
    }

    dispatchConnectionOpen(ctx: ConnectionContext): void {
        this.expectedConnections.open({ id: ctx.id, generationId: ctx.generationId });
        for (const cb of this.webSocketServerCallbacks.values()) {
            try {
                cb.onConnection?.(ctx);
            }
            catch (e) {
                console.error('Callback onConnection failed:', e);
            }
        }
    }

    private dispatchCloseEvent(ctx: ConnectionContext, ev: CloseEvent): void {
        if (this.connections.get(ctx.id) === ctx) {
            this.connections.delete(ctx.id);
            this.generationVersions.delete(ctx.id);
        }
        this.expectedConnections.release({ id: ctx.id, generationId: ctx.generationId });

        for (const cb of this.webSocketServerCallbacks.values()) {
            try {
                const completion = cb.onClose?.(ctx, ev);
                if (completion) {
                    void Promise.resolve(completion).catch((error) => {
                        console.error('Callback onClose failed:', error);
                    });
                }
            }
            catch (e) {
                console.error('Callback onClose failed:', e);
            }
        }
    }

    private async dispatchMessage(
        ctx: ConnectionContext,
        event: MessageEvent
    ): Promise<JsonMessageRejection | undefined> {
        if (this.connections.get(ctx.id) !== ctx) {
            return undefined;
        }
        if (this.onMessageCallbacks.size === 0) {
            this.decodeMessage(ctx, event);
            return undefined;
        }
        let decoded: { readonly value: unknown; } | undefined;
        const decode = () => {
            decoded ??= { value: this.decodeMessage(ctx, event) };
            return decoded.value;
        };
        let rejection: JsonMessageRejection | undefined;
        for (const callback of this.onMessageCallbacks.values()) {
            if (this.connections.get(ctx.id) !== ctx) {
                return rejection;
            }
            const rejected = callback.maxMessageBytes === undefined
                ? undefined
                : validateJsonMessageSize(event.data, callback.maxMessageBytes).left;
            if (rejected) {
                rejection = rejected;
                continue;
            }
            try {
                await callback.onMessage(ctx, decode, event);
            }
            catch (error) {
                console.error('Callback onMessage failed:', error);
            }
        }
        return rejection;
    }

    private decodeMessage(ctx: ConnectionContext, event: MessageEvent): unknown {
        if (typeof event.data !== 'string') {
            return event.data;
        }
        try {
            const value = parseALWireText(event.data);
            ctx.readsSlimForm ||= event.data.startsWith(SLIM_FORM_MARKER);
            return value;
        }
        catch (error) {
            for (const callback of this.webSocketServerCallbacks.values()) {
                try {
                    callback.onParseError?.(ctx, event.data, error);
                }
                catch (callbackError) {
                    console.error('Callback onParseError failed:', callbackError);
                }
            }
            return event.data;
        }
    }

    closeConnection(connectionId: string, code?: number, reason?: string): boolean {
        const ctx = this.connections.get(connectionId);
        if (!ctx) {
            return false;
        }

        this.closeContext(ctx, code, reason);
        return true;
    }

    /** Closes the connection registered under this id as replaced, unless it is as new as the replacement, or newer. */
    closeReplacedConnection(connectionId: string, replacement: JsonWebSocketServer.Replacement): void {
        const ctx = this.connections.get(connectionId);
        if (ctx !== undefined && !this.isOvertaken(connectionId, replacement.generationVersion)) {
            const close = replacement.isOpen ? CONNECTION_REPLACED_CLOSE : REPLACEMENT_NOT_OPEN_CLOSE;
            this.closeContext(ctx, close.code, close.reason);
        }
    }

    /** The version each registered connection came with, by connection id, as it stands now. */
    getGenerationVersions(): ReadonlyMap<string, number> {
        return new Map(this.generationVersions);
    }

    private closeContext(ctx: ConnectionContext, code?: number, reason?: string): void {
        if (ctx.socket.readyState === WebSocket.CLOSING || ctx.socket.readyState === WebSocket.CLOSED) {
            return;
        }

        ctx.socket.close(code, reason);
    }

    // --------------------
    // Send API
    // --------------------

    encode(message: TopicWebSocketMessage): EncodedJsonWebSocketMessage {
        const { topicId } = message.route;
        const json = toFrame(topicId, JSON.stringify(message));
        let slim: JsonWebSocketFrame | undefined;
        return {
            ...json,
            toSlim: () => slim ??= toFrame(topicId, toALSlimWireText(message) ?? json.text)
        };
    }

    sendEncoded(
        connectionId: string,
        encoded: EncodedJsonWebSocketMessage,
        evidence?: JsonWebSocketServer.SendEvidence
    ): void {
        const ctx = this.connections.get(connectionId);
        if (!ctx || !ctx.isOpen) {
            throw new Error(`JsonWebSocketServer: cannot send; connection not open: ${connectionId}`);
        }

        // Preserve receiver, method and argument evaluation before stating actual invocation.
        const socket = ctx.socket;
        const send = socket.send;
        const frame = ctx.readsSlimForm ? encoded.toSlim() : encoded;
        const text = frame.text;
        if (evidence !== undefined) {
            evidence.nativeCall = 'invoked';
        }
        // A dropped frame never reached submission, so the evidence keeps `invoked`, as for a native throw.
        if (send.call(socket, text) === DROPPED_FRAME) {
            throw new JsonWebSocketDroppedFrameError(connectionId);
        }
        if (evidence !== undefined) {
            evidence.nativeCall = 'returned';
        }
        this.reportFrameSent(frame.sentFrame);
    }

    trySendEncodedToContext(
        context: ConnectionContext,
        encoded: EncodedJsonWebSocketMessage
    ): boolean {
        if (this.connections.get(context.id) !== context || !context.isOpen) {
            return false;
        }

        try {
            if (context.socket.acceptsOutbound?.(encoded.text) === false) {
                return false;
            }
            const frame = context.readsSlimForm ? encoded.toSlim() : encoded;
            if (context.socket.send(frame.text) === DROPPED_FRAME) {
                console.error(`WebSocket frame dropped for ${context.id}`);
                return false;
            }
            this.reportFrameSent(frame.sentFrame);
            return true;
        }
        catch (error) {
            console.error(`WebSocket send failed for ${context.id}`, error);
            return false;
        }
    }

    /** Every send here reports its own frame; a caller that writes to a socket itself reports it here. */
    reportFrameSent(frame: JsonWebSocketServer.SentFrame): void {
        for (const callback of this.webSocketServerCallbacks.values()) {
            try {
                callback.onFrameSent?.(frame);
            }
            catch (error) {
                console.error('Callback onFrameSent failed:', error);
            }
        }
    }
}

function toFrame(topicId: string, text: string): JsonWebSocketFrame {
    return { text, sentFrame: { topicId, byteLength: computeUtf8ByteLength(text) } };
}
