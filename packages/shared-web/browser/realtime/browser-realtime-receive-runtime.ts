import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarRealtimeListener, RallarRealtimeMessage } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { AsyncNotifications } from '@shared/cache/async-notifications.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { RtcDataChannelPayload } from '@shared/webrtc/qrtc-data-channel.ts';

const RALLAR_REALTIME_LIFECYCLE_CALLBACK_ID = 'rallar:realtime:lifecycle';

export namespace BrowserRealtimeReceiveRuntime {
    export interface Input {
        readMiddleware(): ApiMiddleware | undefined;
    }

    export interface MessageInput {
        readonly peerId: string;
        readonly laneId: string;
        readonly data: RtcDataChannelPayload;
        readonly event: MessageEvent<RtcDataChannelPayload>;
    }
}

/** Owns realtime lane subscriptions, inbound decoding, and peer callback lifetime. */
export class BrowserRealtimeReceiveRuntime {
    private readonly binaryListeners = new Map<string, AsyncNotifications<RallarRealtimeMessage<ArrayBuffer>>>();
    private readonly jsonListeners = new Map<string, AsyncNotifications<RallarRealtimeMessage<ApiJsonValue>>>();
    private readonly input: BrowserRealtimeReceiveRuntime.Input;

    constructor(input: BrowserRealtimeReceiveRuntime.Input) {
        this.input = input;
    }

    onJson<T>(laneId: string, listener: RallarRealtimeListener<T>): RallarUnsubscribe {
        const listeners = this.jsonListeners.get(laneId) ??
            new AsyncNotifications<RallarRealtimeMessage<ApiJsonValue>>();
        // JSON syntax is validated below; the public generic remains the caller's application payload contract.
        const subscription = listeners.subscribe(listener as RallarRealtimeListener<ApiJsonValue>);
        this.jsonListeners.set(laneId, listeners);
        this.registerLaneCallbacks(laneId);
        return () => {
            subscription.unsubscribe();
            this.deleteLaneIfUnused(laneId);
        };
    }

    onBinary(
        laneId: string,
        listener: RallarRealtimeListener<ArrayBuffer>
    ): RallarUnsubscribe {
        const listeners = this.binaryListeners.get(laneId) ??
            new AsyncNotifications<RallarRealtimeMessage<ArrayBuffer>>();
        const subscription = listeners.subscribe(listener);
        this.binaryListeners.set(laneId, listeners);
        this.registerLaneCallbacks(laneId);
        return () => {
            subscription.unsubscribe();
            this.deleteLaneIfUnused(laneId);
        };
    }

    attachPeerLifecycle(middlewareContext: ApiMiddleware): void {
        middlewareContext.middleware.webRtcConnectionService.onRtcPeerLifecycleDo(
            RALLAR_REALTIME_LIFECYCLE_CALLBACK_ID,
            {
                onCreated: (peer) => this.registerCallbacksForPeer(peer),
                onDeleted: (peer) => this.removeCallbacksForPeer(peer)
            }
        );
    }

    detachPeerLifecycle(middlewareContext = this.input.readMiddleware()): void {
        middlewareContext?.middleware.webRtcConnectionService.removeRtcPeerLifecycleById(
            RALLAR_REALTIME_LIFECYCLE_CALLBACK_ID
        );
    }

    attachLaneCallbacks(): void {
        for (const laneId of this.laneIds()) {
            this.registerLaneCallbacks(laneId);
        }
    }

    detachLaneCallbacks(middlewareContext = this.input.readMiddleware()): void {
        if (!middlewareContext) {
            return;
        }
        for (const peerId of middlewareContext.middleware.webRtcConnectionService.knownPeerIds()) {
            const peer = middlewareContext.middleware.webRtcConnectionService.readPeer(peerId);
            if (peer) {
                this.removeCallbacksForPeer(peer);
            }
        }
    }

    private laneIds(): readonly string[] {
        return [...new Set([...this.jsonListeners.keys(), ...this.binaryListeners.keys()])];
    }

    private callbackId(laneId: string): string {
        return `rallar:realtime:${laneId}`;
    }

    private registerCallbacksForPeer(peer: WebRtcConnectionService.Peer, laneId?: string): void {
        const selectedLaneIds = laneId ? [laneId] : this.laneIds();
        for (const currentLaneId of selectedLaneIds) {
            peer.channels.get(currentLaneId)?.onRawMessageDo(
                this.callbackId(currentLaneId),
                {
                    onMessage: async (data, event) =>
                        await this.dispatchMessage({
                            peerId: peer.peerId,
                            laneId: currentLaneId,
                            data,
                            event
                        })
                }
            );
        }
    }

    private registerLaneCallbacks(laneId: string): void {
        const middlewareContext = this.input.readMiddleware();
        if (!middlewareContext) {
            return;
        }
        for (const peerId of middlewareContext.middleware.webRtcConnectionService.activePeerIds()) {
            const peer = middlewareContext.middleware.webRtcConnectionService.readPeer(peerId);
            if (peer) {
                this.registerCallbacksForPeer(peer, laneId);
            }
        }
    }

    private removeCallbacksForPeer(peer: WebRtcConnectionService.Peer): void {
        for (const laneId of this.laneIds()) {
            peer.channels.get(laneId)?.removeOnRawMessageCallbackById(
                this.callbackId(laneId)
            );
        }
    }

    private async dispatchMessage(input: BrowserRealtimeReceiveRuntime.MessageInput): Promise<void> {
        if (typeof input.data === 'string') {
            await this.dispatchJson(input, input.data);
            return;
        }
        await this.dispatchBinary(input, input.data);
    }

    private async dispatchJson(input: BrowserRealtimeReceiveRuntime.MessageInput, data: string): Promise<void> {
        const listeners = this.jsonListeners.get(input.laneId);
        if (!listeners || listeners.size === 0) {
            return;
        }
        let parsed: ApiJsonValue;
        try {
            parsed = parseALWireText(data);
        }
        catch {
            console.error('Error parsing Rallar realtime JSON message');
            return;
        }
        await listeners.publishConcurrent(toRealtimeMessage(input, parsed), reportRealtimeListenerError);
    }

    private async dispatchBinary(
        input: BrowserRealtimeReceiveRuntime.MessageInput,
        data: Exclude<RtcDataChannelPayload, string>
    ): Promise<void> {
        const listeners = this.binaryListeners.get(input.laneId);
        if (!listeners || listeners.size === 0) {
            return;
        }
        const bytes = await toArrayBuffer(data);
        await listeners.publishConcurrent(toRealtimeMessage(input, bytes), reportRealtimeListenerError);
    }

    private deleteLaneIfUnused(laneId: string): void {
        if (this.jsonListeners.get(laneId)?.size === 0) {
            this.jsonListeners.delete(laneId);
        }
        if (this.binaryListeners.get(laneId)?.size === 0) {
            this.binaryListeners.delete(laneId);
        }
        if (this.jsonListeners.has(laneId) || this.binaryListeners.has(laneId)) {
            return;
        }
        const middlewareContext = this.input.readMiddleware();
        for (const peerId of middlewareContext?.middleware.webRtcConnectionService.knownPeerIds() ?? []) {
            middlewareContext?.middleware.webRtcConnectionService.readPeer(peerId)?.channels.get(laneId)
                ?.removeOnRawMessageCallbackById(this.callbackId(laneId));
        }
    }
}

function toRealtimeMessage<T>(
    input: BrowserRealtimeReceiveRuntime.MessageInput,
    data: T
): RallarRealtimeMessage<T> {
    return {
        peerId: input.peerId,
        laneId: input.laneId,
        data,
        event: input.event,
        receivedAtEpochMs: Date.now()
    };
}

function reportRealtimeListenerError(error: Error): void {
    console.error('Error notifying Rallar realtime listener', error);
}

async function toArrayBuffer(data: Exclude<RtcDataChannelPayload, string>): Promise<ArrayBuffer> {
    if (data instanceof ArrayBuffer) {
        return data;
    }
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer;
    }
    return await data.arrayBuffer();
}
