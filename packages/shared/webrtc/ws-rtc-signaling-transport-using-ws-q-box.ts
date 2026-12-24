import { newALEventRoute, newALUnicastMessage, type ALMessage } from '../al-contracts/al-contract.ts';
import {
    hasALDeliveryDurableWork,
    type ALDeliveryAdmissionVerdict
} from '../alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundEnqueueResult } from '../alm/outbound/al-outbound-message-runtime.ts';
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

/** What one admission of a signaling message means for the peer that is waiting on it. */
type SignalAdmissionOutcome = 'accepted' | 'retryable' | 'terminal';

/**
 * How long a rejected signal waits before its one re-send. The gates that produce a retryable status
 * -- a rate limit, a tripped dequeue circuit, a route that is not up yet -- clear on their own; this
 * is long enough for that and short enough to stay well inside a peer's readiness budget.
 */
const SIGNAL_ADMISSION_RETRY_DELAY_MS = 250;

export namespace WsRtcSignalingTransportUsingWsQBox {
    export interface Dependencies {
        readonly creationEpochMs: () => number;
        /**
         * The room a signal to the peer names (D1256): the first in the connection's application and workspace that
         * allows dialing the peer. Undefined when none does, and the signal is then not sent.
         */
        readonly resolveSignalRoom: (peerId: string) => GroupRef | undefined;
        /** Absent when nothing drains the outbox on a wake. */
        readonly wakeOutbox?: () => void;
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
     * A rejected signal is re-admitted once, as the same message rather than a new negotiation: the
     * peer that produced it is already in `have-local-offer`, where `onnegotiationneeded` cannot fire
     * again, so a dropped offer strands that peer for the rest of its life. Re-admitting the same
     * message id is idempotent, and a status that will never clear is thrown immediately instead.
     *
     * A signal names its room, and the server relays it only between current members of that room (D1256): a signal
     * for a peer that no room of the connection's application and workspace allows dialing is never admitted.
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
                options: { groupRef: room }
            }
        );
        const admitted = await this.admitSignal(message, payload);
        if (toSignalAdmissionOutcome(admitted.verdict) === 'accepted') {
            return;
        }
        if (toSignalAdmissionOutcome(admitted.verdict) === 'terminal') {
            throw toSignalAdmissionError(admitted);
        }
        await pauseFor(SIGNAL_ADMISSION_RETRY_DELAY_MS);
        const readmitted = await this.admitSignal(message, payload);
        if (toSignalAdmissionOutcome(readmitted.verdict) !== 'accepted') {
            throw toSignalAdmissionError(readmitted);
        }
    }

    private async admitSignal(message: ALMessage, payload: QRtcSignalingMessage): Promise<ALOutboundEnqueueResult> {
        const diagnostics = this.signalingDiagnostics;
        if (diagnostics) {
            recordRtcSignalTransport(diagnostics, payload, { disposition: 'submission', id: message.id });
        }
        let result: ALOutboundEnqueueResult;
        try {
            result = await this.qbox.enqueueOutboxIfAbsent(message);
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
                admission: result.verdict.kind,
                id: message.id
            });
        }
        if (hasALDeliveryDurableWork(result.verdict)) {
            this.dependencies.wakeOutbox?.();
        }
        return result;
    }
}

function toSignalAdmissionOutcome(verdict: ALDeliveryAdmissionVerdict): SignalAdmissionOutcome {
    switch (verdict.kind) {
        case 'admitted':
        case 'duplicate':
        case 'pending':
            return 'accepted';
        case 'unroutable':
        case 'deferred':
            return 'retryable';
        case 'refused':
        case 'superseded':
        case 'expired':
        case 'skipped':
        case 'storage-unavailable':
        case 'failed':
            return 'terminal';
    }
}

function toSignalAdmissionError(result: ALOutboundEnqueueResult): Error {
    return new QRtcSignalingAdmissionError(
        result.verdict,
        result.message.id.msgId,
        result.reason ?? `Signaling admission returned ${result.verdict.kind}`
    );
}

function pauseFor(delayMs: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, delayMs));
}
