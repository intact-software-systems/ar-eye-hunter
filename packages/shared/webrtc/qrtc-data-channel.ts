import type { ALMessage } from '../al-contracts/al-contract.ts';
import { parseALWireText, SLIM_FORM_MARKER } from '../al-contracts/wire-form/parse-al-wire-text.ts';
import { toALSlimWireText } from '../al-contracts/wire-form/to-al-slim-wire-text.ts';
import type { ApiJsonValue } from '../api/api-json-value.ts';
import { validateJsonMessageSize } from '../api/json-message-validation.ts';
import { createDefaultTimers, type Timers } from '../resilience/timers.ts';
import { scheduleAtDeadline } from '../resilience/timing/schedule-at-deadline.ts';
import { waitForNextTask } from '../resilience/timing/wait-for-next-task.ts';
import { toError } from '../resilience/to-error.ts';
import type { TransportFaultPort } from '../transport-faults/transport-fault-port.ts';

import { OnQRtcMessageCallback, QRtcClientCallbacks } from './qrtc-client-callbacks.ts';
import { QRtcPeerConnection } from './qrtc-peer-connection.ts';
import {
    computeRtcDeadlineRejection,
    readRtcQueuedSendRejection,
    RtcDataChannelSendQueue,
    type RtcSendRejection
} from './rtc-data-channel-send-queue.ts';
import { toRtcRetiredNativeSnapshot } from './rtc-native-observation-boundary.ts';
import {
    readRtcNativeEventError,
    readRtcTypedErrorUnavailableReason,
    toRtcNativeErrorIsTyped,
    toRtcUnavailable
} from './rtc-native-observation-values.ts';
import type { RtcSignalingDiagnostics } from './rtc-signaling-diagnostics.ts';

export type RtcDataChannelPayload =
    | string
    | Blob
    | ArrayBuffer
    | ArrayBufferView<ArrayBuffer>;

export type RtcDataChannelOverflowMode =
    | 'drop-new'
    | 'drop-old'
    | 'replace-by-key'
    | 'queue';

export interface RtcDataChannelFlowControlPolicy {
    readonly highWatermarkBytes?: number;
    readonly lowWatermarkBytes?: number;
    readonly overflow?: RtcDataChannelOverflowMode;
    readonly maxQueueItems?: number;
}

export interface RtcDataChannelSendOptions {
    readonly key?: string;
    /** The longest wait in the queue, elapsed on the device's clock since `now` answered. */
    readonly maxAgeMs?: number;
    /** Absolute deadline on the server's clock, independent of time spent preparing or queueing this send. */
    readonly expiresAtEpochMs?: number;
    /** The device time `maxAgeMs` counts from. Absent, the time of the call. */
    readonly now?: () => number;
    /** Stops local queued work only; submission to the native channel cannot be undone. */
    readonly signal?: AbortSignal;
    /** Reports a terminal local outcome in a microtask; observer completion never gates transport work. */
    readonly onSettled?: (settlement: QRtcDataChannel.SendSettlement) => void | Promise<void>;
}

export interface RtcDataChannelSendResult {
    readonly status: 'sent' | 'queued' | 'dropped' | 'replaced' | 'closed' | 'cancelled' | 'expired';
    readonly reason?: string;
    readonly key?: string;
    readonly bufferedAmount: number;
}

export interface RtcDataChannelCounters {
    readonly sent: number;
    readonly queued: number;
    readonly dropped: number;
    readonly replaced: number;
    readonly closed: number;
    readonly cancelled: number;
    readonly expired: number;
    readonly flushed: number;
    readonly droppedOldest: number;
    readonly droppedStale: number;
    readonly receivedRaw: number;
    readonly receivedString: number;
    readonly receivedBinary: number;
}

export interface RtcDataChannelHealth {
    readonly peerId: string;
    readonly label: string;
    readonly state: string;
    readonly role: string;
    readonly readyState?: RTCDataChannelState;
    readonly binaryType?: BinaryType;
    readonly bufferedAmount: number;
    readonly bufferedAmountLowThreshold: number;
    readonly queuedItemCount: number;
    readonly rawCallbackCount: number;
    readonly messageCallbackCount: number;
    readonly lifecycleCallbackCount: number;
    readonly flowControl: Required<RtcDataChannelFlowControlPolicy>;
    readonly counters: RtcDataChannelCounters;
}

export interface RtcRawMessageCallback {
    onMessage: (data: RtcDataChannelPayload, ev: MessageEvent<RtcDataChannelPayload>) => Promise<void>;
}

export const DEFAULT_RTC_DATA_CHANNEL_OPEN_TIMEOUT_MS = 5_000;

const RtcSessionState = {
    Idle: 'Idle',
    Connecting: 'Connecting',
    Open: 'Open',
    Closed: 'Closed',
    Failed: 'Failed'
} as const;

type RtcSessionState = (typeof RtcSessionState)[keyof typeof RtcSessionState];

const RtcRole = {
    None: 'None',
    Initiator: 'Initiator',
    Receiver: 'Receiver'
} as const;

type RtcRole = (typeof RtcRole)[keyof typeof RtcRole];

type RtcApplicationMessage = ApiJsonValue | RtcDataChannelPayload;

interface RtcMessageSubscription {
    readonly callback: OnQRtcMessageCallback;
    readonly type: string;
}

interface RtcDataChannelOpenWaiter {
    resolve: (isOpen: boolean) => void;
    timeout: ReturnType<typeof setTimeout> | undefined;
    readonly signal: AbortSignal | undefined;
    readonly onAbort: () => void;
}

interface RtcQueuedPayload {
    readonly data: RtcDataChannelPayload;
    readonly onSettled: RtcDataChannelSendOptions['onSettled'];
}

/** What a scripted transport fault leaves of a send: the drop's settled result, a rewritten frame, or the send as given. */
type RtcFaultedSend =
    | Readonly<{ kind: 'reject'; result: RtcDataChannelSendResult; }>
    | Readonly<{ kind: 'send-rewritten'; data: string; }>
    | Readonly<{ kind: 'pass'; }>;

const DEFAULT_FLOW_CONTROL: Required<RtcDataChannelFlowControlPolicy> = {
    highWatermarkBytes: 64 * 1024,
    lowWatermarkBytes: 16 * 1024,
    overflow: 'drop-new',
    maxQueueItems: 32
};

const createInitialCounters = (): Record<keyof RtcDataChannelCounters, number> => ({
    sent: 0,
    queued: 0,
    dropped: 0,
    replaced: 0,
    closed: 0,
    cancelled: 0,
    expired: 0,
    flushed: 0,
    droppedOldest: 0,
    droppedStale: 0,
    receivedRaw: 0,
    receivedString: 0,
    receivedBinary: 0
});

/** How long an accepted channel may still read `connecting`; a browser that settles it does so within milliseconds. */
const ACCEPTED_CHANNEL_SETTLE_MS = 1_000;

export namespace QRtcDataChannel {
    export interface NativeCapture {
        readonly binding: QRtcPeerConnection.ChannelObservationBinding;
        readonly row: RtcSignalingDiagnostics.NativeObservation;
    }
    export interface NativeObservation {
        readonly binding: QRtcPeerConnection.ChannelObservationBinding;
        readonly channel: RTCDataChannel;
        firstError: RtcSignalingDiagnostics.NativeError | undefined;
        firstTypedError: RtcSignalingDiagnostics.NativeError | undefined;
        typedReadUnavailableReason: 'read-failed' | 'unsupported' | undefined;
        retired: boolean;
        capturing: boolean;
        errorCapturing: boolean;
    }

    /** Local ownership outcome. `sent` establishes native submission, not receiver acknowledgement. */
    export interface SendDisposition {
        readonly submissionAttempted: boolean;
        readonly status: 'sent' | 'dropped' | 'superseded' | 'expired' | 'closed' | 'failed' | 'cancelled';
        readonly reason: string | undefined;
    }

    export interface SendSettlement extends SendDisposition {
        readonly key: string | undefined;
        readonly bufferedAmount: number;
    }

    export interface Clocks {
        /**
         * The latest time it can be on the server, which every send deadline is judged by; undefined while no calibrated
         * server time is held. Read only for a send that has a deadline.
         */
        readonly readServerExpiryEpochMs: () => number | undefined;
        /** This device's wall clock, which measures only how long a send has waited (`maxAgeMs`). */
        readonly readDeviceEpochMs: () => number;
    }

    export interface InputDto {
        readonly peerId: string;
        readonly dataChannelName: string;
        readonly faultPort: TransportFaultPort;
        readonly clocks: Clocks;
        readonly dataChannelInit?: RTCDataChannelInit;
        readonly binaryType?: BinaryType;
        readonly flowControl?: RtcDataChannelFlowControlPolicy;
    }

    export interface Status {
        state: RtcSessionState;
        role: RtcRole;
        dc: RTCDataChannel | undefined;
    }
}

export class QRtcDataChannel {
    private nativeObservation: QRtcDataChannel.NativeObservation | undefined;
    /** Whether the other end of the current channel reads the slim form: it opened the channel saying so, or wrote that form. */
    private readsSlimForm = false;

    public readonly status: QRtcDataChannel.Status;

    private readonly clientCallbacks = new Map<string, QRtcClientCallbacks>();
    private readonly onMessageCallbacks = new Map<string, RtcMessageSubscription>();
    private readonly onRawMessageCallbacks = new Map<string, RtcRawMessageCallback>();
    private readonly sendQueue = new RtcDataChannelSendQueue<RtcQueuedPayload>();
    private readonly queuedSendCancellations = new Map<
        RtcDataChannelSendQueue.QueuedSend<RtcQueuedPayload>,
        () => void
    >();
    private cancelQueueExpiry: (() => void) | undefined;
    private readonly openWaiters: RtcDataChannelOpenWaiter[] = [];
    private readonly counters = createInitialCounters();
    private readonly flowControlPolicy: Required<RtcDataChannelFlowControlPolicy>;

    public readonly peerConnection: QRtcPeerConnection;
    public readonly input: QRtcDataChannel.InputDto;
    private readonly timers: Timers;

    constructor(
        peerConnection: QRtcPeerConnection,
        input: QRtcDataChannel.InputDto
    ) {
        this.peerConnection = peerConnection;
        this.input = input;
        this.timers = { ...createDefaultTimers(), nowMs: input.clocks.readDeviceEpochMs };
        this.flowControlPolicy = { ...DEFAULT_FLOW_CONTROL, ...input.flowControl };
        this.status = {
            state: RtcSessionState.Idle,
            role: RtcRole.None,
            dc: undefined
        };
    }

    reset(): void {
        this.peerConnection.removeDataChannelCallbackById(this.dataChannelCallbackId());
        this.resolveOpenWaiters(false);
        const original = this.status.dc;
        const final = this.captureNativeRetirement('reset');
        if (this.status.dc !== original) {
            return;
        }
        this.closeDataChannelIfPresent();
        this.clearQueuedSends('closed', 'Data channel reset');
        this.status.state = RtcSessionState.Idle;
        this.publishNativeCapture(final);
    }

    clearCallbacks() {
        this.clientCallbacks.clear();
        this.onMessageCallbacks.clear();
        this.onRawMessageCallbacks.clear();
    }

    private closeDataChannelIfPresent(): void {
        const dataChannel = this.status.dc;
        if (!dataChannel) {
            return;
        }
        this.clearQueuedSends('closed', 'Data channel closed');
        try {
            dataChannel.close();
        }
        catch (error) {
            console.error('Error closing data channel', toError(error));
        }
        finally {
            this.clearDataChannelReference(dataChannel);
        }
    }

    onRtcCallbacksDo(
        id: string,
        clientCallbacks: QRtcClientCallbacks
    ) {
        this.clientCallbacks.set(id, clientCallbacks);
        return this;
    }

    removeRtcCallbackById(id: string): boolean {
        return this.clientCallbacks.delete(id);
    }

    onRtcMessageDo(
        id: string,
        onMessage: OnQRtcMessageCallback,
        type: string = '*'
    ) {
        this.onMessageCallbacks.set(
            id,
            {
                callback: onMessage,
                type
            }
        );

        return this;
    }

    removeOnRtcMessageCallbackById(id: string): boolean {
        return this.onMessageCallbacks.delete(id);
    }

    sendJson<T>(
        data: T,
        options: RtcDataChannelSendOptions = {}
    ): RtcDataChannelSendResult {
        return this.sendRaw(JSON.stringify(data), options);
    }

    /** In the slim form once the other end is known to read it, and as JSON before. */
    sendMessage(message: ALMessage, options: RtcDataChannelSendOptions = {}): RtcDataChannelSendResult {
        return this.sendPayloadOrMessage(JSON.stringify(message), options, message);
    }

    sendBinary(
        data: ArrayBuffer | ArrayBufferView<ArrayBuffer>,
        options: RtcDataChannelSendOptions = {}
    ): RtcDataChannelSendResult {
        return this.sendRaw(data, options);
    }

    sendRaw(
        data: RtcDataChannelPayload,
        options: RtcDataChannelSendOptions = {}
    ): RtcDataChannelSendResult {
        return this.sendPayloadOrMessage(data, options, undefined);
    }

    /** `data` is the message's JSON text when a message is sent, which is what a scripted fault reads. */
    private sendPayloadOrMessage(
        data: RtcDataChannelPayload,
        options: RtcDataChannelSendOptions,
        message: ALMessage | undefined
    ): RtcDataChannelSendResult {
        const initialRejection = this.readSendRejection(options);
        if (initialRejection) {
            return this.rejectSend(initialRejection, options);
        }
        const dc = this.status.dc;
        if (!dc || this.getLaneReadyState() !== 'open') {
            this.settleSend(options.onSettled, {
                status: 'closed',
                reason: 'Data channel not open',
                key: options.key,
                submissionAttempted: false
            });
            return this.recordSendResult('closed', 'Data channel not open', options.key);
        }

        const faulted = this.resolveFaultedSend(data, options);
        if (faulted.kind === 'reject') {
            return faulted.result;
        }
        const slim = message && this.readsSlimForm ? toALSlimWireText(message) : undefined;
        const sent = faulted.kind === 'send-rewritten' ? faulted.data : slim ?? data;

        this.flushQueuedSends();

        const submissionRejection = this.readSendRejection(options);
        if (submissionRejection) {
            return this.rejectSend(submissionRejection, options);
        }
        if (this.status.dc !== dc || dc.readyState !== 'open') {
            return this.rejectSend(
                { status: 'closed', reason: 'Data channel changed before native submission' },
                options
            );
        }

        if (this.isBackPressured(dc)) {
            return this.enqueueBackPressuredSend(sent, options);
        }

        return this.submitNativeSend(dc, sent, options);
    }

    private readSendRejection(options: RtcDataChannelSendOptions): RtcSendRejection | undefined {
        if (options.signal?.aborted === true) {
            return { status: 'cancelled', reason: 'Send cancelled before native submission' };
        }
        return options.expiresAtEpochMs === undefined
            ? undefined
            : computeRtcDeadlineRejection(options.expiresAtEpochMs, this.input.clocks.readServerExpiryEpochMs());
    }

    private submitNativeSend(
        dc: RTCDataChannel,
        data: RtcDataChannelPayload,
        options: RtcDataChannelSendOptions
    ): RtcDataChannelSendResult {
        try {
            this.sendPayload(dc, data);
        }
        catch (error) {
            this.settleSend(options.onSettled, {
                status: 'failed',
                reason: 'Native data channel send failed',
                key: options.key,
                submissionAttempted: true
            });
            throw error;
        }
        this.settleSend(options.onSettled, {
            status: 'sent',
            reason: undefined,
            key: options.key,
            submissionAttempted: true
        });
        return this.recordSendResult('sent', undefined, options.key);
    }

    /** A `delay` decision is not supported for RTC in F1 and is treated as `pass`. */
    private resolveFaultedSend(data: RtcDataChannelPayload, options: RtcDataChannelSendOptions): RtcFaultedSend {
        const decision = typeof data === 'string' ? this.input.faultPort.decideSend('rtc', data) : undefined;
        if (decision?.kind === 'rewrite') {
            return { kind: 'send-rewritten', data: decision.serialized };
        }
        if (decision?.kind !== 'drop') {
            return { kind: 'pass' };
        }
        const reason = `Transport fault ${decision.faultId}`;
        this.settleSend(options.onSettled, {
            status: 'dropped',
            reason,
            key: options.key,
            submissionAttempted: false
        });
        return { kind: 'reject', result: this.recordSendResult('dropped', reason, options.key) };
    }

    onRawMessageDo(
        id: string,
        callback: RtcRawMessageCallback
    ): QRtcDataChannel {
        this.onRawMessageCallbacks.set(id, callback);
        return this;
    }

    removeOnRawMessageCallbackById(id: string): boolean {
        return this.onRawMessageCallbacks.delete(id);
    }

    readHealth(): RtcDataChannelHealth {
        const dc = this.status.dc;
        return {
            peerId: this.input.peerId,
            label: this.input.dataChannelName,
            state: this.getLaneState(),
            role: this.status.role,
            readyState: this.getLaneReadyState(),
            binaryType: dc?.binaryType,
            bufferedAmount: dc?.bufferedAmount ?? 0,
            bufferedAmountLowThreshold: dc?.bufferedAmountLowThreshold ??
                this.flowControlPolicy.lowWatermarkBytes,
            queuedItemCount: this.sendQueue.size,
            rawCallbackCount: this.onRawMessageCallbacks.size,
            messageCallbackCount: this.onMessageCallbacks.size,
            lifecycleCallbackCount: this.clientCallbacks.size,
            flowControl: this.flowControlPolicy,
            counters: { ...this.counters }
        };
    }

    waitUntilOpen(
        timeoutMs: number = DEFAULT_RTC_DATA_CHANNEL_OPEN_TIMEOUT_MS,
        signal?: AbortSignal
    ): Promise<boolean> {
        if (signal?.aborted) {
            return Promise.resolve(false);
        }
        if (this.getLaneReadyState() === 'open') {
            return Promise.resolve(true);
        }

        if (
            this.status.state === RtcSessionState.Closed ||
            this.status.state === RtcSessionState.Failed ||
            this.status.dc?.readyState === 'closing' ||
            this.status.dc?.readyState === 'closed' ||
            timeoutMs <= 0
        ) {
            return Promise.resolve(false);
        }

        return new Promise<boolean>((resolve) => {
            const waiter: RtcDataChannelOpenWaiter = {
                resolve,
                timeout: undefined,
                signal,
                onAbort: () => this.resolveOpenWaiter(waiter, false)
            };

            waiter.timeout = setTimeout(
                () => this.resolveOpenWaiter(waiter, false),
                timeoutMs
            );
            this.openWaiters.push(waiter);
            signal?.addEventListener('abort', waiter.onAbort, { once: true });
            if (signal?.aborted) {
                waiter.onAbort();
            }
        });
    }

    connect(isInitiator: boolean): void {
        if (this.isOpen() || !this.isReadyToConnect()) {
            return;
        }

        this.clearTerminalDataChannelReference();
        this.status.state = RtcSessionState.Connecting;
        this.status.role = isInitiator ? RtcRole.Initiator : RtcRole.Receiver;
        this.peerConnection.onDataChannelDo(
            this.dataChannelCallbackId(),
            (event) => this.acceptRemoteDataChannel(event)
        );

        if (isInitiator) {
            this.status.dc = this.peerConnection.createDataChannel(
                this.input.dataChannelName,
                {
                    ...this.input.dataChannelInit,
                    // An accepting end that reads the slim form reads here that this one does too.
                    protocol: this.input.dataChannelInit?.protocol ?? SLIM_FORM_MARKER
                }
            );
            this.readsSlimForm = false;
            this.setupDataChannelCallbacks(this.status.dc, (created) => this.openDataChannel(created));
        }
    }

    private acceptRemoteDataChannel(event: RTCDataChannelEvent): Promise<void> {
        if (event.channel.label !== this.input.dataChannelName) {
            return Promise.resolve();
        }
        if (this.status.dc && this.status.dc !== event.channel) {
            const original = this.status.dc;
            const final = this.captureNativeRetirement('replacement');
            if (this.status.dc !== original) {
                return Promise.resolve();
            }
            this.closeDataChannelIfPresent();
            this.publishNativeCapture(final);
        }
        this.status.dc = event.channel;
        this.readsSlimForm = event.channel.protocol === SLIM_FORM_MARKER;
        this.status.state = RtcSessionState.Connecting;
        this.setupDataChannelCallbacks(event.channel, (accepted) => this.openAcceptedDataChannel(accepted));
        this.timers.schedule(() => this.closeUnsettledDataChannel(event.channel), ACCEPTED_CHANNEL_SETTLE_MS);
        return Promise.resolve();
    }

    /**
     * Chromium can report an accepted channel open, let it fall back to `connecting` about a millisecond later without an
     * event, and leave it there. The peer's messages still arrive, but every send throws. Closing the channel ends it at
     * the peer too, which then creates another one (D1304).
     */
    private closeUnsettledDataChannel(dataChannel: RTCDataChannel): void {
        if (this.status.dc !== dataChannel || dataChannel.readyState !== 'connecting') {
            return;
        }
        dataChannel.close();
        // The browser lost this channel's `open`, so its `close` event is not waited for.
        void this.closeDataChannel(dataChannel);
    }

    /**
     * Chromium starts to report what leaves an accepted channel's buffer only after the task of its `datachannel` and
     * `open` events. Bytes sent inside that task stay in `bufferedAmount` until a later send, and at the high watermark
     * this lane makes none, so the lane opens to its senders one task later (D1162).
     */
    private async openAcceptedDataChannel(dataChannel: RTCDataChannel): Promise<void> {
        await waitForNextTask();
        if (dataChannel.readyState !== 'open' || this.status.dc !== dataChannel) {
            return;
        }
        if (this.status.state === RtcSessionState.Open) {
            // The channel fell back and is open again: the lane opened before, only later waiters are to be told.
            this.resolveOpenWaiters(true);
            return;
        }
        await this.openDataChannel(dataChannel);
    }

    private setupDataChannelCallbacks(
        dataChannel: RTCDataChannel,
        onOpen: (dataChannel: RTCDataChannel) => Promise<void>
    ): void {
        this.configureDataChannel(dataChannel);
        dataChannel.onopen = () => onOpen(dataChannel);
        dataChannel.onmessage = (event) => this.dispatchDataChannelMessage(dataChannel, event);
        dataChannel.onclose = () => this.closeDataChannel(dataChannel);
        dataChannel.onerror = (event) => this.failDataChannel(dataChannel, event);
        const binding = this.peerConnection.createChannelObservationBinding();
        if (this.status.dc !== dataChannel) {
            return;
        }
        this.nativeObservation = binding
            ? {
                binding,
                channel: dataChannel,
                firstError: undefined,
                firstTypedError: undefined,
                typedReadUnavailableReason: undefined,
                retired: false,
                capturing: false,
                errorCapturing: false
            }
            : undefined;
        const created = this.captureNativeOrdinary('created');
        this.publishNativeCapture(created);
    }

    disposeNativeObservations(): void {
        if (this.nativeObservation) {
            this.nativeObservation.retired = true;
        }
    }

    readNativeChannel(
        pc: RTCPeerConnection | undefined,
        dc: RTCDataChannel | undefined
    ): RtcSignalingDiagnostics.CompactChannel | undefined {
        const observation = this.nativeObservation;
        if (!observation || observation.retired || observation.binding.parent.pc !== pc || observation.channel !== dc) {
            return undefined;
        }
        const native = this.captureNativeSnapshot(observation);
        return observation.retired || observation.binding.parent.retired ? undefined : Object.freeze({
            identity: observation.binding.identity,
            channelState: native.state.channelState
        });
    }

    private captureNativeSnapshot(
        observation: QRtcDataChannel.NativeObservation
    ): RtcSignalingDiagnostics.NativeSnapshot {
        const scope = this.peerConnection.getNativeObservationScope();
        const input = {
            observation,
            nativeSequence: scope?.nextSequence() ?? 0,
            capture: scope?.getCaptureStatus() ?? parentSnapshotUnavailable(),
            readFailed: observation.capturing
        };
        if (observation.capturing) {
            return this.peerConnection.readNativeChannelSnapshot(input);
        }
        observation.capturing = true;
        try {
            return this.peerConnection.readNativeChannelSnapshot(input);
        }
        finally {
            observation.capturing = false;
        }
    }

    private captureNativeOrdinary(action: 'created' | 'channel-open'): QRtcDataChannel.NativeCapture | undefined {
        const observation = this.nativeObservation;
        if (
            !observation || observation.retired || !this.peerConnection.getNativeObservationScope()?.consumeOrdinary()
        ) {
            return undefined;
        }
        const identity = {
            localSessionId: this.peerConnection.input.sessionId,
            peerSessionId: this.input.peerId,
            signalType: undefined,
            offerId: undefined
        };
        const native = this.captureNativeSnapshot(observation);
        if (observation.retired || observation.binding.parent.retired) {
            return undefined;
        }
        return {
            binding: observation.binding,
            row: action === 'created'
                ? Object.freeze({ ...identity, kind: 'native-lifetime', action, native })
                : Object.freeze({ ...identity, kind: 'native-state', trigger: action, native })
        };
    }

    private captureNativeRetirement(
        retirement: RtcSignalingDiagnostics.Retirement
    ): QRtcDataChannel.NativeCapture | undefined {
        const observation = this.nativeObservation;
        if (!observation || observation.retired) {
            return undefined;
        }
        const captured = this.captureNativeSnapshot(observation);
        if (observation.retired) {
            return undefined;
        }
        observation.retired = true;
        const native = toRtcRetiredNativeSnapshot(captured);
        if (!this.peerConnection.getNativeObservationScope()?.consumeTerminal(observation.binding.admission, 'final')) {
            return undefined;
        }
        return {
            binding: observation.binding,
            row: Object.freeze({
                localSessionId: this.peerConnection.input.sessionId,
                peerSessionId: this.input.peerId,
                signalType: undefined,
                offerId: undefined,
                kind: 'native-lifetime',
                action: 'retiring',
                retirement,
                native
            })
        };
    }

    private publishNativeCapture(capture: QRtcDataChannel.NativeCapture | undefined): void {
        if (capture) {
            this.peerConnection.recordChannelObservation(capture.binding, capture.row);
        }
    }

    private async openDataChannel(dataChannel: RTCDataChannel): Promise<void> {
        if (this.status.dc !== dataChannel) {
            return;
        }
        const capture = this.captureNativeOrdinary('channel-open');
        if (this.status.dc !== dataChannel) {
            return;
        }
        this.status.state = RtcSessionState.Open;
        this.resolveOpenWaiters(true);
        for (const callback of this.clientCallbacks.values()) {
            try {
                await callback.onOpen?.();
            }
            catch (error) {
                console.error('Callback onOpen failed', toError(error));
            }
        }
        this.publishNativeCapture(capture);
    }

    private async dispatchDataChannelMessage(
        dataChannel: RTCDataChannel,
        event: MessageEvent<RtcDataChannelPayload>
    ): Promise<void> {
        if (this.status.dc !== dataChannel) {
            return;
        }
        if (this.status.state !== RtcSessionState.Open) {
            // A message is a task of its own, so the lane need not wait for the one its open event posted.
            void this.openDataChannel(dataChannel);
        }
        const isRawDelivered = await this.dispatchRawMessage(event);
        this.countReceived(event);
        if (this.onMessageCallbacks.size === 0) {
            if (!isRawDelivered) {
                console.warn('Received message with no registered callbacks');
            }
            return;
        }

        await this.dispatchApplicationMessage(dataChannel, event, isRawDelivered);
    }

    private async dispatchApplicationMessage(
        dataChannel: RTCDataChannel,
        event: MessageEvent<RtcDataChannelPayload>,
        isRawDelivered: boolean
    ): Promise<void> {
        let isDelivered = isRawDelivered;
        let message: RtcApplicationMessage = event.data;
        let hasDecoded = false;
        for (const subscription of this.onMessageCallbacks.values()) {
            if (this.status.dc !== dataChannel) {
                return;
            }
            try {
                if (subscription.callback.maxMessageBytes !== undefined) {
                    const validated = validateJsonMessageSize(event.data, subscription.callback.maxMessageBytes);
                    if (validated.left) {
                        await subscription.callback.onRejected?.(validated.left, event);
                        isDelivered = true;
                        continue;
                    }
                }
                if (!hasDecoded) {
                    try {
                        message = this.decodeApplicationMessage(event.data);
                        hasDecoded = true;
                    }
                    catch {
                        if (!isRawDelivered) {
                            console.error('Failed to parse WebRTC JSON message');
                        }
                        return;
                    }
                }
                const messageType = typeof message === 'object' && message !== null && 'type' in message
                    ? message.type
                    : undefined;
                if (messageType && subscription.type !== '*' && subscription.type !== messageType) {
                    continue;
                }
                await subscription.callback.onMessage(message, event);
                isDelivered = true;
            }
            catch (error) {
                console.error('Callback onMessage failed', toError(error));
            }
        }
        if (!isDelivered) {
            console.warn('Received message with unknown callback type');
        }
    }

    private decodeApplicationMessage(data: RtcDataChannelPayload): RtcApplicationMessage {
        if (typeof data !== 'string') {
            return data;
        }
        const value = parseALWireText(data);
        this.readsSlimForm ||= data.startsWith(SLIM_FORM_MARKER);
        return value;
    }

    private async closeDataChannel(dataChannel: RTCDataChannel): Promise<void> {
        if (this.status.dc !== dataChannel) {
            return;
        }
        const capture = this.captureNativeRetirement('channel-close');
        if (this.status.dc !== dataChannel) {
            return;
        }
        this.status.state = RtcSessionState.Closed;
        this.resolveOpenWaiters(false);
        this.clearQueuedSends('closed', 'Data channel closed');
        this.clearDataChannelReference(dataChannel);
        await this.notifyCloseCallbacks();
        this.publishNativeCapture(capture);
    }

    private captureNativeError(event: Event): QRtcDataChannel.NativeCapture | undefined {
        let firstErrorCapture: QRtcDataChannel.NativeCapture | undefined;
        const observation = this.nativeObservation;
        const scope = this.peerConnection.getNativeObservationScope();
        if (observation && !observation.retired && scope?.getActive()) {
            const previousErrorCapture = observation.errorCapturing;
            observation.errorCapturing = true;
            let facts: RtcSignalingDiagnostics.NativeErrorFacts;
            try {
                facts = readRtcNativeEventError(event);
            }
            finally {
                observation.errorCapturing = previousErrorCapture;
            }
            const error = Object.freeze({
                ...facts,
                source: 'channel-error' as const,
                identity: observation.binding.identity,
                nativeSequence: scope.nextSequence()
            });
            if (!observation.retired) {
                const first = !observation.firstError;
                const typed = !observation.firstTypedError && toRtcNativeErrorIsTyped(error);
                observation.firstError ??= error;
                observation.typedReadUnavailableReason = readRtcTypedErrorUnavailableReason(
                    error,
                    observation.typedReadUnavailableReason
                );
                this.peerConnection.retainChannelNativeError(observation.binding, error);
                if (typed) {
                    observation.firstTypedError ??= error;
                }
                if ((first || typed) && scope.consumeOrdinary()) {
                    const native = this.captureNativeSnapshot(observation);
                    if (!observation.retired && !observation.binding.parent.retired) {
                        firstErrorCapture = {
                            binding: observation.binding,
                            row: Object.freeze({
                                localSessionId: this.peerConnection.input.sessionId,
                                peerSessionId: this.input.peerId,
                                signalType: undefined,
                                offerId: undefined,
                                kind: 'native-first-error',
                                first: first && typed ? 'both' : first ? 'observed' : 'typed',
                                error,
                                native
                            })
                        };
                    }
                }
            }
        }
        return firstErrorCapture;
    }

    private async failDataChannel(dataChannel: RTCDataChannel, event: Event): Promise<void> {
        if (this.status.dc !== dataChannel) {
            return;
        }
        const firstErrorCapture = this.captureNativeError(event);
        const capture = this.captureNativeRetirement('channel-error');
        if (this.status.dc !== dataChannel) {
            return;
        }
        this.status.state = RtcSessionState.Failed;
        this.resolveOpenWaiters(false);
        this.clearQueuedSends('failed', 'Data channel failed');
        this.clearDataChannelReference(dataChannel);
        await this.notifyErrorCallbacks();
        await this.notifyCloseCallbacks();
        this.publishNativeCapture(firstErrorCapture);
        this.publishNativeCapture(capture);
    }

    isOpen(): boolean {
        return this.getLaneReadyState() === 'open';
    }

    /** The native state as senders may use it: an open channel reads `connecting` until this lane has opened. */
    private getLaneReadyState(): RTCDataChannelState | undefined {
        const readyState = this.status.dc?.readyState;
        return readyState === 'open' && this.status.state !== RtcSessionState.Open ? 'connecting' : readyState;
    }

    /** An opened lane whose channel fell back to `connecting` is not open to anyone who reads its health. */
    private getLaneState(): RtcSessionState {
        return this.hasFallenBack() ? RtcSessionState.Connecting : this.status.state;
    }

    /** Whether the lane opened and its channel then fell back to `connecting`, without an event. */
    hasFallenBack(): boolean {
        return this.status.state === RtcSessionState.Open && this.status.dc?.readyState === 'connecting';
    }

    isReadyToConnect() {
        return this.status.state === RtcSessionState.Idle ||
            this.status.state === RtcSessionState.Failed ||
            this.status.state === RtcSessionState.Closed;
    }

    private clearTerminalDataChannelReference(): void {
        const dc = this.status.dc;
        if (
            !dc ||
            (
                this.status.state !== RtcSessionState.Closed &&
                this.status.state !== RtcSessionState.Failed &&
                dc.readyState !== 'closing' &&
                dc.readyState !== 'closed'
            )
        ) {
            return;
        }

        this.clearQueuedSends('closed', 'Data channel closed');
        this.clearDataChannelReference(dc);
    }

    private clearDataChannelReference(dc: RTCDataChannel): void {
        dc.onmessage = null;
        dc.onopen = null;
        dc.onclose = null;
        dc.onerror = null;
        dc.onbufferedamountlow = null;

        if (this.status.dc === dc) {
            this.status.dc = undefined;
        }
    }

    private async notifyCloseCallbacks(): Promise<void> {
        for (const callback of this.clientCallbacks.values()) {
            try {
                await callback.onClose?.();
            }
            catch (e) {
                console.error('Callback onClose failed', toError(e));
            }
        }
    }

    private async notifyErrorCallbacks(): Promise<void> {
        for (const callback of this.clientCallbacks.values()) {
            try {
                await callback.onError?.();
            }
            catch (e) {
                console.error('Callback onError failed', toError(e));
            }
        }
    }

    private dataChannelCallbackId(): string {
        return `${this.input.peerId}:${this.input.dataChannelName}`;
    }

    private resolveOpenWaiters(isOpen: boolean): void {
        const waiters = this.openWaiters.splice(0);
        for (const waiter of waiters) {
            if (waiter.timeout) {
                clearTimeout(waiter.timeout);
            }
            waiter.signal?.removeEventListener('abort', waiter.onAbort);
            waiter.resolve(isOpen);
        }
    }

    private resolveOpenWaiter(
        waiter: RtcDataChannelOpenWaiter,
        isOpen: boolean
    ): void {
        const index = this.openWaiters.indexOf(waiter);
        if (index < 0) {
            return;
        }

        this.openWaiters.splice(index, 1);
        if (waiter.timeout) {
            clearTimeout(waiter.timeout);
        }
        waiter.signal?.removeEventListener('abort', waiter.onAbort);
        waiter.resolve(isOpen);
    }

    private configureDataChannel(dc: RTCDataChannel): void {
        if (this.input.binaryType) {
            dc.binaryType = this.input.binaryType;
        }

        dc.bufferedAmountLowThreshold = this.flowControlPolicy
            .lowWatermarkBytes;
        dc.onbufferedamountlow = () => {
            if (this.status.dc === dc) {
                this.flushQueuedSends();
            }
        };
    }

    private async dispatchRawMessage(event: MessageEvent<RtcDataChannelPayload>): Promise<boolean> {
        let isDelivered = false;
        for (const callback of this.onRawMessageCallbacks.values()) {
            try {
                await callback.onMessage(event.data, event);
                isDelivered = true;
            }
            catch (e) {
                console.error('Callback onRawMessage failed', toError(e));
            }
        }

        return isDelivered;
    }

    private enqueueBackPressuredSend(
        payload: RtcDataChannelPayload,
        options: RtcDataChannelSendOptions
    ): RtcDataChannelSendResult {
        const policy = this.flowControlPolicy;
        const createdAtEpochMs = (options.now ?? this.input.clocks.readDeviceEpochMs)();
        const queued: RtcDataChannelSendQueue.QueuedSend<RtcQueuedPayload> = {
            payload: { data: payload, onSettled: options.onSettled },
            key: options.key,
            maxAgeMs: options.maxAgeMs,
            expiresAtEpochMs: options.expiresAtEpochMs,
            createdAtEpochMs
        };

        const offerResult = this.sendQueue.offer(queued, policy);
        if (offerResult.droppedOldest) {
            this.counters.droppedOldest += 1;
        }
        if (offerResult.displaced) {
            this.settleQueuedSend(
                offerResult.displaced,
                {
                    status: offerResult.status === 'replaced' ? 'superseded' : 'dropped',
                    reason: offerResult.status === 'replaced' ? 'Replaced queued payload' : 'Queue capacity exceeded',
                    submissionAttempted: false
                }
            );
        }
        if (offerResult.status === 'dropped') {
            this.settleSend(options.onSettled, {
                status: 'dropped',
                reason: offerResult.reason,
                key: options.key,
                submissionAttempted: false
            });
        }
        else {
            this.observeQueuedCancellation(queued, options.signal);
        }
        this.scheduleQueueExpiry();

        return this.recordSendResult(
            offerResult.status,
            offerResult.reason,
            offerResult.key
        );
    }

    private flushQueuedSends(): void {
        const dc = this.status.dc;
        if (!dc || dc.readyState !== 'open' || this.sendQueue.size === 0) {
            return;
        }

        this.expireQueuedSends();
        while (this.status.dc === dc && dc.readyState === 'open' && !this.isBackPressured(dc)) {
            const next = this.sendQueue.shift();
            if (!next) {
                break;
            }
            const rejection = readRtcQueuedSendRejection(next, this.input.clocks);
            if (rejection) {
                this.settleRejectedQueuedSend(next, rejection);
                continue;
            }
            try {
                this.sendPayload(dc, next.payload.data);
                this.counters.flushed += 1;
                this.counters.sent += 1;
                this.settleQueuedSend(next, { status: 'sent', reason: undefined, submissionAttempted: true });
            }
            catch {
                this.counters.dropped += 1;
                this.settleQueuedSend(next, {
                    status: 'failed',
                    reason: 'Native data channel send failed',
                    submissionAttempted: true
                });
            }
        }
        this.scheduleQueueExpiry();
    }

    private sendPayload(
        dc: RTCDataChannel,
        payload: RtcDataChannelPayload
    ): void {
        if (typeof payload === 'string') {
            dc.send(payload);
            return;
        }

        if (payload instanceof ArrayBuffer) {
            dc.send(payload);
            return;
        }

        if (ArrayBuffer.isView(payload)) {
            dc.send(payload);
            return;
        }

        dc.send(payload);
    }

    private expireQueuedSends(): void {
        for (const { queued, rejection } of this.sendQueue.removeRejected(this.input.clocks)) {
            this.settleRejectedQueuedSend(queued, rejection);
        }
    }

    private settleRejectedQueuedSend(
        queued: RtcDataChannelSendQueue.QueuedSend<RtcQueuedPayload>,
        rejection: RtcSendRejection
    ): void {
        if (rejection.status === 'expired') {
            this.counters.droppedStale += 1;
        }
        this.settleQueuedSend(queued, { ...rejection, submissionAttempted: false });
    }

    private scheduleQueueExpiry(): void {
        this.cancelQueueExpiry?.();
        this.cancelQueueExpiry = undefined;
        const expiryDelayMs = this.sendQueue.readNextExpiryDelayMs(this.input.clocks);
        if (expiryDelayMs === undefined) {
            return;
        }
        this.cancelQueueExpiry = scheduleAtDeadline(this.timers, this.timers.nowMs() + expiryDelayMs, () => {
            this.cancelQueueExpiry = undefined;
            this.expireQueuedSends();
            this.scheduleQueueExpiry();
        });
    }

    private clearQueuedSends(status: 'closed' | 'failed', reason: string): void {
        const removed = this.sendQueue.clear();
        this.scheduleQueueExpiry();
        for (const queued of removed) {
            this.settleQueuedSend(queued, { status, reason, submissionAttempted: false });
        }
    }

    private observeQueuedCancellation(
        queued: RtcDataChannelSendQueue.QueuedSend<RtcQueuedPayload>,
        signal: AbortSignal | undefined
    ): void {
        if (!signal) {
            return;
        }
        const onAbort = () => {
            if (this.sendQueue.remove(queued)) {
                this.counters.cancelled += 1;
                this.settleQueuedSend(queued, {
                    status: 'cancelled',
                    reason: 'Send cancelled before native submission',
                    submissionAttempted: false
                });
                this.scheduleQueueExpiry();
            }
        };
        this.queuedSendCancellations.set(queued, () => signal.removeEventListener('abort', onAbort));
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) {
            onAbort();
        }
    }

    private settleQueuedSend(
        queued: RtcDataChannelSendQueue.QueuedSend<RtcQueuedPayload>,
        disposition: QRtcDataChannel.SendDisposition
    ): void {
        this.queuedSendCancellations.get(queued)?.();
        this.queuedSendCancellations.delete(queued);
        this.settleSend(queued.payload.onSettled, { ...disposition, key: queued.key });
    }

    private settleSend(
        observer: RtcDataChannelSendOptions['onSettled'],
        disposition: QRtcDataChannel.SendDisposition & Readonly<{ key: string | undefined; }>
    ): void {
        if (!observer) {
            return;
        }
        const settlement: QRtcDataChannel.SendSettlement = {
            ...disposition,
            bufferedAmount: this.status.dc?.bufferedAmount ?? 0
        };
        void Promise.resolve().then(() => observer(settlement)).catch((error) => {
            console.error('RTC send settlement observer failed', toError(error));
        });
    }

    private rejectSend(rejection: RtcSendRejection, options: RtcDataChannelSendOptions): RtcDataChannelSendResult {
        this.settleSend(options.onSettled, { ...rejection, key: options.key, submissionAttempted: false });
        return this.recordSendResult(rejection.status, rejection.reason, options.key);
    }

    private isBackPressured(dc: RTCDataChannel): boolean {
        return dc.bufferedAmount >= this.flowControlPolicy.highWatermarkBytes;
    }

    private recordSendResult(
        status: RtcDataChannelSendResult['status'],
        reason: string | undefined,
        key: string | undefined
    ): RtcDataChannelSendResult {
        this.counters[status] += 1;
        return {
            status,
            reason,
            key,
            bufferedAmount: this.status.dc?.bufferedAmount ?? 0
        };
    }

    private countReceived(event: MessageEvent<RtcDataChannelPayload>): void {
        this.counters.receivedRaw += 1;
        if (typeof event.data === 'string') {
            this.counters.receivedString += 1;
            return;
        }

        this.counters.receivedBinary += 1;
    }
}

function parentSnapshotUnavailable(): RtcSignalingDiagnostics.CaptureStatus {
    return Object.freeze({
        scopeId: toRtcUnavailable('disabled'),
        scope: 'unavailable',
        ordinaryRowsSuppressed: false,
        admissionLimited: false,
        payloadLimited: false
    });
}
