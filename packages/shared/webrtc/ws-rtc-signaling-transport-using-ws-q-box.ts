import { newALEventRoute, newALUnicastMessage, type ALMessage } from '../al-contracts/al-contract.ts';
import { validateALMessageResourceLimits } from '../al-contracts/al-message-resource-limits.ts';
import type { ALDeliveryAdmissionVerdict } from '../alm/delivery/al-delivery-lifecycle.ts';
import type { GroupRef } from '../api/group-types.ts';
import { toError } from '../resilience/to-error.ts';
import { WsQueueBoxClientService } from '../services/ws-queue-box-client-service.ts';
import { QRtcSignalingAdmissionError } from './qrtc-signaling-admission.ts';
import {
    QRtcSignalingMessage,
    QRtcSignalingTransport,
    QRtcSignalingTransportInput
} from './qrtc-signaling-contracts.ts';
import { recordRtcSignalTransport, type RtcSignalingDiagnostics } from './rtc-signaling-diagnostics.ts';

/** How long a signal may travel: the server and the receiving page drop one that is older. */
const SIGNAL_LIFETIME_MS = 30_000;

type SignalRefusal = Extract<ALDeliveryAdmissionVerdict, { kind: 'unroutable' | 'refused' | 'failed'; }>;

export namespace WsRtcSignalingTransportUsingWsQBox {
    export interface Dependencies {
        readonly creationEpochMs: () => number;
        /**
         * The room a signal to the peer names (D1256): the first in the connection's application and workspace that
         * allows dialing the peer. Undefined when none does, and the signal is then not sent.
         */
        readonly resolveSignalRoom: (peerId: string) => GroupRef | undefined;
    }
}

export class WsRtcSignalingTransportUsingWsQBox implements QRtcSignalingTransport {
    private readonly id: string = 'signaling-ws-' + crypto.randomUUID();

    public readonly qbox: WsQueueBoxClientService;
    public readonly typeId: string;
    private readonly dependencies: WsRtcSignalingTransportUsingWsQBox.Dependencies;
    private signalingDiagnostics: RtcSignalingDiagnostics | undefined;

    constructor(
        qbox: WsQueueBoxClientService,
        typeId: string,
        dependencies: WsRtcSignalingTransportUsingWsQBox.Dependencies
    ) {
        this.qbox = qbox;
        this.typeId = typeId;
        this.dependencies = dependencies;
    }

    connect(input: QRtcSignalingTransportInput): Promise<void> {
        this.signalingDiagnostics = input.signalingDiagnostics;
        this.registerSocketLifecycle(input);
        this.registerInboxReceiver(input);
        return this.qbox.socket.connect();
    }

    private registerSocketLifecycle(input: QRtcSignalingTransportInput): void {
        this.qbox.socket.onWebsocketCallbacksDo(
            this.id,
            {
                onOpen: async () => {
                    try {
                        await input.callbacks.onOpen(input.sessionId, input.token);
                    }
                    catch (error) {
                        console.error('Error in onOpen handler', toError(error));
                    }
                },
                onClose: async () => {
                    try {
                        await input.callbacks.onClose(input.sessionId, input.token);
                    }
                    catch (error) {
                        console.error('Error in onClose handler', toError(error));
                    }
                },
                onError: async (error: Event) => {
                    try {
                        await input.callbacks.onError(input.sessionId, input.token, error.toString());
                    }
                    catch (error) {
                        console.error('Error in onError handler', toError(error));
                    }
                }
            }
        );
    }

    private registerInboxReceiver(input: QRtcSignalingTransportInput): void {
        this.qbox.onInboxMessageDo(
            this.typeId,
            {
                onMessage: async (message) => {
                    try {
                        return await input.callbacks.onMessage(input.sessionId, input.token, message);
                    }
                    catch (error) {
                        console.error('Error in onMessage handler', toError(error));
                    }
                }
            }
        );
    }

    /**
     * Writes the signal to the socket in the calling turn, or fails there: nothing stores it, waits for the socket or
     * tries it again. Each call is a new message, so a signal that its owner sends again passes the receiver's
     * duplicate check, and it names the room that allows dialing the peer when it is sent.
     *
     * A signal names its room, and the server relays it only between current members of that room (D1256): a signal
     * for a peer that no room of the connection's application and workspace allows dialing is never sent.
     */
    async send(payload: QRtcSignalingMessage): Promise<void> {
        const room = this.dependencies.resolveSignalRoom(payload.toId);
        if (room === undefined) {
            throw new Error(`RTC signal for ${payload.toId} names no room: no room it may name allows dialing it.`);
        }
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: this.dependencies.creationEpochMs(),
                senderId: payload.fromId,
                route: newALEventRoute(this.typeId, payload.toId),
                toPeerId: payload.toId,
                typeId: this.typeId,
                resource: payload,
                options: { groupRef: room, ttlMs: SIGNAL_LIFETIME_MS }
            }
        );
        const refusal = this.writeSignal(message, payload);
        if (refusal) {
            throw new QRtcSignalingAdmissionError(refusal, message.id.msgId, refusal.detail);
        }
    }

    private writeSignal(message: ALMessage, payload: QRtcSignalingMessage): SignalRefusal | undefined {
        const diagnostics = this.signalingDiagnostics;
        if (diagnostics) {
            recordRtcSignalTransport(diagnostics, payload, { disposition: 'submission', id: message.id });
        }
        let refusal: SignalRefusal | undefined;
        try {
            const oversized = validateALMessageResourceLimits(message).at(0);
            refusal = oversized
                ? { kind: 'failed', detail: oversized.message }
                : toSignalRefusal(this.qbox.sendLive(message));
        }
        catch (error) {
            if (diagnostics) {
                recordRtcSignalTransport(diagnostics, payload, { disposition: 'submission-error', id: message.id });
            }
            throw error;
        }
        if (diagnostics) {
            recordRtcSignalTransport(diagnostics, payload, {
                disposition: 'admission',
                admission: refusal?.kind ?? 'admitted',
                id: message.id
            });
        }
        return refusal;
    }
}

function toSignalRefusal(sent: WsQueueBoxClientService.LiveSendResult): SignalRefusal | undefined {
    switch (sent) {
        case 'sent':
            return undefined;
        case 'socket-closed':
            return { kind: 'unroutable', reason: 'no-route', detail: 'The WebSocket is not open' };
        case 'congested':
            return { kind: 'refused', reason: 'congested', detail: 'The WebSocket is backpressured' };
    }
}
