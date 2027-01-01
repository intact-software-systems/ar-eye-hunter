import type { ALMessage } from '../al-contracts/al-contract.ts';
import { parseALWireText } from '../al-contracts/wire-form/parse-al-wire-text.ts';
import { toALSlimWireText } from '../al-contracts/wire-form/to-al-slim-wire-text.ts';
import { validateJsonMessageSize, type JsonMessageRejection } from '../api/json-message-validation.ts';
import { toError } from '../resilience/to-error.ts';
import type {
    TransportFaultPort,
    WebSocketSubmissionReadinessFaultPort
} from '../transport-faults/transport-fault-port.ts';

import { SOCKET_CLOCK_REPLY_PREFIX } from './socket-clock.ts';
import { WebSocketOpenError } from './web-socket-open-error.ts';

export interface WebSocketClientCallbacks {
    onOpen?: (ev: Event) => void;
    onError?: (ev: Event) => void;
    onClose?: (ev: CloseEvent) => void;
    /** The client's owner gave up reconnecting; nothing tries again. */
    onReconnectExhausted?: () => void;
    /** A connect got no URL, and so no ticket either, and opened no socket. */
    onUrlFailed?: (error: Error) => void;
}

export interface OnWebSocketMessageCallback {
    readonly maxMessageBytes?: number;
    onRejected?: (reason: JsonMessageRejection, ev: MessageEvent) => Promise<void>;
    onMessage: (data: unknown, ev: MessageEvent) => Promise<void>;
}

export interface WebSocketConnectOptions {
    readonly requestId?: string;
    readonly signal?: AbortSignal;
}

export type WebSocketUrlProvider = (
    options: WebSocketConnectOptions
) => string | Promise<string>;

const SILENT_SOCKET_REASON = 'silent-socket';

export class JsonWebSocketClient {
    public url: string;
    public ws?: WebSocket = undefined;
    private connectPromise?: Promise<void> = undefined;
    /** Of the current socket. */
    private socketListening: AbortController | undefined;
    private readonly urlProvider: WebSocketUrlProvider;
    private resolvedRequestId: string | undefined;
    private closeGeneration = 0;
    private readonly faultPort: TransportFaultPort;

    private readonly webSocketClientCallbacks = new Map<string, WebSocketClientCallbacks>();
    private readonly onMessageCallbacks = new Map<string, OnWebSocketMessageCallback>();

    constructor(url: string | WebSocketUrlProvider, faultPort: TransportFaultPort) {
        this.faultPort = faultPort;
        if (typeof url === 'string') {
            this.url = url;
            this.urlProvider = () => url;
            return;
        }

        this.url = '';
        this.urlProvider = url;
    }

    // --------------------
    // Callback registry
    // --------------------

    onWebSocketMessageDo(
        id: string,
        onMessage: OnWebSocketMessageCallback
    ) {
        this.onMessageCallbacks.set(id, onMessage);
        return this;
    }

    onWebsocketCallbacksDo(
        id: string,
        webSocketClientCallbacks: WebSocketClientCallbacks
    ) {
        this.webSocketClientCallbacks.set(id, webSocketClientCallbacks);
        return this;
    }

    removeWebsocketCallbackById(id: string): boolean {
        return this.webSocketClientCallbacks.delete(id);
    }

    removeOnMessageCallbackById(id: string): boolean {
        return this.onMessageCallbacks.delete(id);
    }

    // --------------------
    // Connect, send and close
    // --------------------

    /** Whether a URL, and so any ticket it carries, was already issued for this connect request identity. */
    isUrlResolvedFor(requestId: string | undefined): boolean {
        return requestId !== undefined && this.resolvedRequestId === requestId;
    }

    async connect(options: WebSocketConnectOptions = {}): Promise<void> {
        if (this.ws?.readyState === WebSocket.OPEN) {
            return Promise.resolve();
        }

        if (options.signal?.aborted) {
            throw new Error('WebSocket connect aborted.');
        }

        if (!this.connectPromise) {
            let connectPromise: Promise<void>;
            connectPromise = this.openSocket(options)
                .finally(() => {
                    if (this.connectPromise === connectPromise) {
                        this.connectPromise = undefined;
                    }
                });
            this.connectPromise = connectPromise;
        }

        return await this.connectPromise;
    }

    private async openSocket(options: WebSocketConnectOptions): Promise<void> {
        const closeGeneration = this.closeGeneration;
        let nextUrl: string;
        try {
            nextUrl = await this.urlProvider(options);
        }
        catch (error) {
            this.notifyLifecycle((callback) => callback.onUrlFailed?.(toError(error)));
            throw error;
        }
        // A socket opened for a closed client would take its session's place from the connection that followed it.
        if (this.closeGeneration !== closeGeneration) {
            throw new Error('WebSocket client was closed while connecting.');
        }
        this.resolvedRequestId = options.requestId;
        if (options.signal?.aborted) {
            throw new Error('WebSocket connect aborted.');
        }
        this.url = nextUrl;
        const socket = new WebSocket(nextUrl);
        this.ws = socket;
        const opened = this.waitForSocketOpen(socket, options.signal);
        this.addSocketEventListeners(socket);
        await opened;
    }

    private waitForSocketOpen(socket: WebSocket, signal: AbortSignal | undefined): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            let settled = false;
            const settle = (error: Error | undefined) => {
                if (settled) {
                    return;
                }
                settled = true;
                signal?.removeEventListener('abort', onAbort);
                socket.removeEventListener('open', onOpen);
                socket.removeEventListener('error', onError);
                socket.removeEventListener('close', onClose);
                if (error) {
                    reject(error);
                }
                else {
                    resolve();
                }
            };
            const onOpen = () => settle(undefined);
            const onError = (event: Event) => settle(new WebSocketOpenError('WebSocket error. Type: ' + event.type));
            const onClose = (event: CloseEvent) =>
                settle(new WebSocketOpenError('WebSocket is closed. Code: ' + event.code + ' Reason ' + event.reason));
            const onAbort = () => {
                if (this.ws === socket) {
                    this.ws = undefined;
                }
                settle(new Error('WebSocket connect aborted.'));
                socket.close(1000, 'connect-aborted');
            };
            socket.addEventListener('open', onOpen);
            socket.addEventListener('error', onError);
            socket.addEventListener('close', onClose);
            signal?.addEventListener('abort', onAbort, { once: true });
            if (signal?.aborted) {
                onAbort();
            }
        });
    }

    private addSocketEventListeners(socket: WebSocket): void {
        this.socketListening = new AbortController();
        const options = { signal: this.socketListening.signal };
        socket.addEventListener(
            'open',
            (event: Event) => this.notifyLifecycle((callback) => callback.onOpen?.(event)),
            options
        );
        socket.addEventListener('message', (event: MessageEvent) => this.dispatchMessage(socket, event), options);
        socket.addEventListener(
            'error',
            (event: Event) => this.notifyLifecycle((callback) => callback.onError?.(event)),
            options
        );
        socket.addEventListener('close', (event: CloseEvent) => {
            // A delayed close from the previous socket must not invalidate its live replacement.
            if (this.ws && this.ws !== socket) {
                return;
            }
            this.reportClose(socket, event);
        }, options);
    }

    private reportClose(socket: WebSocket, event: CloseEvent): void {
        this.notifyLifecycle((callback) => callback.onClose?.(event));
        if (this.ws === socket) {
            this.ws = undefined;
        }
    }

    /**
     * Ends an open socket whose network path is dead and reports its close at once: the browser reports one only after
     * a closing handshake, which a dead path cannot finish. Nothing the socket still delivers is heard.
     */
    dropSilentSocket(): void {
        const socket = this.ws;
        if (socket?.readyState !== WebSocket.OPEN) {
            return;
        }
        this.socketListening?.abort();
        socket.close(1000, SILENT_SOCKET_REASON);
        this.reportClose(socket, new CloseEvent('close', { code: 1006, reason: SILENT_SOCKET_REASON }));
    }

    notifyReconnectExhausted(): void {
        this.notifyLifecycle((callback) => callback.onReconnectExhausted?.());
    }

    private notifyLifecycle(deliver: (callback: WebSocketClientCallbacks) => void): void {
        for (const callback of this.webSocketClientCallbacks.values()) {
            try {
                deliver(callback);
            }
            catch (error) {
                console.error('WebSocket lifecycle callback failed:', error);
            }
        }
    }

    private async dispatchMessage(socket: WebSocket, event: MessageEvent): Promise<void> {
        if (typeof event.data === 'string' && event.data.startsWith(SOCKET_CLOCK_REPLY_PREFIX)) {
            return;
        }
        for (const callback of this.onMessageCallbacks.values()) {
            if (this.ws !== socket) {
                return;
            }
            try {
                if (callback.maxMessageBytes !== undefined) {
                    const validated = validateJsonMessageSize(event.data, callback.maxMessageBytes);
                    if (validated.left) {
                        await callback.onRejected?.(validated.left, event);
                        continue;
                    }
                }
                await callback.onMessage(parseALWireText(event.data), event);
            }
            catch (error) {
                console.error('Callback onMessage failed:', error);
            }
        }
    }

    send(data: unknown): void {
        this.requireOpenSocket().send(JSON.stringify(data));
    }

    decideSubmissionReadiness(data: string, readinessFaultPort: WebSocketSubmissionReadinessFaultPort): boolean {
        return this.ws?.readyState === 1 && readinessFaultPort.decideSubmissionReadiness(data) === 'ready';
    }

    /** Whether a scripted fault holds this socket backpressured for the message, whatever it has buffered. */
    decideBackpressureFault(message: ALMessage): boolean {
        return this.faultPort.decideBackpressure('ws', message);
    }

    /**
     * Sends JSON text. A scripted fault reads that text. A message then leaves in the slim form, which every server reads,
     * and any other value as it is.
     */
    sendAsJsonString(data: string): void {
        const decision = this.faultPort.decideSend('ws', data);
        if (decision.kind === 'drop') {
            return;
        }
        if (decision.kind === 'delay') {
            setTimeout(() => this.writeToSocketIfOpen(data), decision.delayMs);
            return;
        }

        this.requireOpenSocket().send(toWireText(data));
    }

    private requireOpenSocket(): WebSocket {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            throw new Error('WebSocketClient: cannot send; socket is not open.');
        }
        return this.ws;
    }

    /** A delayed frame settles quietly if the socket closed while it was waiting. */
    private writeToSocketIfOpen(data: string): void {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(toWireText(data));
        }
    }

    close(code?: number, reason?: string): void {
        this.closeGeneration++;
        this.ws?.close(code, reason);
        this.ws = undefined;
        this.connectPromise = undefined;
    }
}

function toWireText(data: string): string {
    return toALSlimWireText(JSON.parse(data)) ?? data;
}
