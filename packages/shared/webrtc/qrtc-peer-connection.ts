import { IceConfig } from '../api/api-config.ts';
import { retainNewest } from '../cache/retain-newest.ts';
import { toExponentialBackoffMs } from '../resilience/ComputeAsyncTask.ts';
import { toError } from '../resilience/to-error.ts';
import { applyRtcMediaPolicy } from './apply-rtc-media-policy.ts';
import {
    computeHeldRtcIceCandidates,
    flushRtcIceCandidateQueue,
    MAX_HELD_RTC_ICE_CANDIDATES,
    resolveRtcHeldIceCandidateRelease,
    resolveRtcIceCandidateAdmission
} from './flush-rtc-ice-candidate-queue.ts';
import { toQRtcSignalingAdmission, type QRtcSignalingAdmission } from './qrtc-signaling-admission.ts';
import {
    QRtcIceCandidateSignal,
    QRtcSignal,
    QRtcSignalingChannel,
    QRtcSignalingMsgType,
    QRtcSignalingSender,
    QRtcSignalingType
} from './qrtc-signaling-contracts.ts';

import { captureNativeErrorFacts } from './native/rtc-native-errors.ts';
import { RtcNativePeerObservation } from './native/rtc-native-peer-observation.ts';
import type { RtcNativeListener } from './rtc-native-observation-boundary.ts';
import type { RtcNativeObservationScope } from './rtc-native-observation-scope.ts';
import { readRtcNativeErrorFacts } from './rtc-native-observation-values.ts';
import {
    recordRtcSignalingObservation,
    type RtcSignalingDiagnostics
} from './rtc-signaling-diagnostics.ts';

const QRtcSessionState = {
    Idle: 'Idle',
    Connecting: 'Connecting',
    Open: 'Open',
    Closed: 'Closed',
    Failed: 'Failed'
} as const;

type QRtcSessionState = (typeof QRtcSessionState)[keyof typeof QRtcSessionState];

export type QRtcOnDataChannelCallback = (event: RTCDataChannelEvent) => Promise<void>;
export type QRtcOnTrackCallback = (event: RTCTrackEvent) => Promise<void>;
export type QRtcOnRemoteStreamCallback = (stream: MediaStream, event: RTCTrackEvent) => Promise<void>;

export interface QRtcMediaPolicy {
    // Bitrate caps (bps)
    readonly maxAudioBitrateBps?: number;
    readonly maxVideoBitrateBps?: number;

    // Video scaling/framerate (best-effort via sender parameters)
    readonly maxVideoFramerate?: number;
    readonly scaleResolutionDownBy?: number;

    // Browser adaptation preference (best-effort)
    readonly degradationPreference?: 'maintain-framerate' | 'maintain-resolution' | 'balanced';

    // Codec preferences in priority order (best-effort)
    readonly preferredVideoCodecs?: readonly string[]; // e.g. ['video/H264','video/VP8']
    readonly preferredAudioCodecs?: readonly string[]; // e.g. ['audio/opus']
}

type QRtcPeerConnectionDiagnosticCounters = {
    -readonly [
        Key in Exclude<
            keyof QRtcPeerConnection.Diagnostics,
            'pendingIceCandidateQueueLength' | 'reconnectAttemptsInFlight' | 'hasReconnectTimer'
        >
    ]: QRtcPeerConnection.Diagnostics[Key];
};

const GENERATION_REFUSAL_BY_SIGNAL_TYPE = {
    Offer: 'offer-superseded',
    Answer: 'answer-superseded',
    IceCandidate: 'ice-superseded'
} as const satisfies Record<QRtcSignalingType, RtcSignalingDiagnostics.GenerationRefusal>;

export namespace QRtcPeerConnection {
    export interface NativeObservationBatch {
        readonly observations: NativeObservationCapture[];
        readonly kind: 'synchronous' | 'operation';
        readonly parent: NativeObservationBatch | undefined;
        readonly binding: NativeBinding | undefined;
        closed: boolean;
    }
    export interface NativeObservationCapture {
        readonly binding: NativeBinding;
        readonly row: RtcSignalingDiagnostics.NativeObservation;
    }
    export interface SignalCapture {
        readonly nativeBatch: NativeObservationBatch;
        readonly pc: RTCPeerConnection | undefined;
        readonly nativeIdentity: RtcSignalingDiagnostics.NativeIdentity;
    }
    export interface NativeSignalCapture extends SignalCapture {
        readonly pc: RTCPeerConnection;
    }
    export interface CandidateOperation {
        readonly nativeBatch: NativeObservationBatch;
        readonly binding: NativeBinding;
        readonly operationOrdinal: number;
        readonly source: 'direct' | 'queue-drain';
    }

    export interface NativeListenerInput {
        readonly event: string;
        readonly listener: EventListener;
        readonly transport: boolean;
    }
    export interface NativeBinding {
        readonly pc: RTCPeerConnection;
        readonly admission: RtcNativeObservationScope.Admission;
        readonly identity: RtcSignalingDiagnostics.NativeIdentity;
        readonly detach: RtcNativeListener[];
        readonly transportDetach: RtcNativeListener[];
        sctp: RTCSctpTransport | undefined;
        dtls: RTCDtlsTransport | undefined;
        ice: RTCIceTransport | undefined;
        transportOrdinal: number;
        attachmentGap: boolean;
        listenerCoverage: 'attached' | 'partial' | 'unavailable';
        transportReason: RtcSignalingDiagnostics.ReadoutUnavailableReason;
        firstError: RtcSignalingDiagnostics.NativeError | undefined;
        firstTypedError: RtcSignalingDiagnostics.NativeError | undefined;
        typedReadUnavailableReason: 'read-failed' | 'unsupported' | undefined;
        lastState: string;
        retired: boolean;
        capturing: boolean;
        errorCapturing: boolean;
        errorWindowAttached: boolean;
    }
    export interface ChannelObservationBinding {
        readonly parent: NativeBinding;
        readonly admission: RtcNativeObservationScope.Admission;
        readonly identity: RtcSignalingDiagnostics.NativeIdentity;
    }
    export interface Dependencies {
        createOfferId(): string;
        readonly signalingDiagnostics?: RtcSignalingDiagnostics;
    }

    export interface StateCallbacks {
        /** An offer of a remote connection that this peer has taken no offer of before is about to be answered. */
        onRemoteConnectionOffered?: () => void;
        onConnected?: () => Promise<void>;
        onDisconnected?: () => Promise<void>;
        onFailed?: () => Promise<void>;
        /**
         * The connection ended: its native connection closed; it refused an answer from a remote connection older than
         * one it applied, which it would refuse for the rest of its lifetime; or it gave up its native connection for a
         * newer remote connection and could not answer that one. The owner removes this instance; `issuer` names which.
         */
        onClosed?: (peerId: string, issuer: QRtcPeerConnection.CloseIssuer) => Promise<void>;
        /**
         * A signal this peer could not hand to the transport: the hop that failed is reported rather
         * than logged and dropped. Of an offer only the first send is reported; it is sent again until
         * it is answered.
         */
        onSignalingFailed?: (failure: QRtcPeerConnection.SignalingFailure) => void;
    }

    /** One outbound signal that never reached the transport, named by the hop that produced it. */
    export type CloseIssuer = Extract<
        RtcSignalingDiagnostics.TerminationIssuer,
        'native-closed' | 'superseded-answer' | 'superseded-remote' | 'replacement-unanswered'
    >;

    export interface SignalingFailure {
        readonly peerSessionId: string;
        readonly signalType: QRtcSignalingType;
        readonly admission: QRtcSignalingAdmission;
        readonly error: Error;
    }

    export interface InputDto {
        readonly sessionId: string;
        readonly token: string;
        readonly peerSessionId: string;
        readonly iceCandidates: IceConfig;
        readonly isPolite: boolean;
        /**
         * Identifies this instance to the remote side: the owning runtime gives each new instance a generation above
         * the ones before and calls `connect()` once per instance, and every signal the instance sends carries it.
         */
        readonly connectionGeneration: number;
    }

    export interface Diagnostics {
        readonly connectCallCount: number;
        readonly connectIgnoredCount: number;
        readonly resetCount: number;
        readonly closedPeerConnectionCount: number;
        readonly negotiationNeededCount: number;
        readonly negotiationSkippedCount: number;
        readonly offerCreatedCount: number;
        readonly inboundOfferCount: number;
        readonly inboundAnswerCount: number;
        readonly inboundIceCandidateCount: number;
        readonly staleAnswerIgnoredCount: number;
        readonly offerCollisionCount: number;
        readonly ignoredOfferCollisionCount: number;
        readonly politeOfferRollbackCount: number;
        readonly outboundOfferCount: number;
        readonly outboundAnswerCount: number;
        readonly outboundIceCandidateCount: number;
        readonly queuedIceCandidateCount: number;
        readonly addedIceCandidateCount: number;
        readonly flushedIceCandidateCount: number;
        readonly ignoredIceCandidateForIgnoredOfferCount: number;
        readonly reconnectAttemptCount: number;
        readonly reconnectTimerAlreadyActiveCount: number;
        readonly reconnectExhaustedCount: number;
        readonly iceRestartCount: number;
        readonly iceRestartSkippedConnectedCount: number;
        readonly disconnectTimerScheduledCount: number;
        readonly disconnectTimerAlreadyActiveCount: number;
        readonly disconnectTimerClearedCount: number;
        readonly disconnectTimerFiredCount: number;
        readonly outboundSignalingErrorCount: number;
        readonly inboundSignalingErrorCount: number;
        readonly pendingIceCandidateQueueLength: number;
        readonly reconnectAttemptsInFlight: number;
        readonly hasReconnectTimer: boolean;
    }

    export interface Status {
        state: QRtcSessionState | undefined;
        pc: RTCPeerConnection | undefined;
        localStream: MediaStream | undefined;
        localSenders: Map<string, RTCRtpSender>;
        remoteStreams: Map<string, MediaStream>;
        mediaPolicy: QRtcMediaPolicy | undefined;
        makingOffer: boolean;
        ignoreOffer: boolean;
        /**
         * What `pc` answered after its last applied description. It is kept because each read of the native attribute waits
         * for another browser thread, and in Chromium only a description was seen to change it (D1389). Undefined without
         * a native connection.
         */
        canTrickleIceCandidates: boolean | null | undefined;
        /** Remote candidates held until the native connection holds the remote description of their generation. */
        iceCandidateQueue: QRtcIceCandidateSignal[];
        reconnectAttempts: number;
        reconnectTimer: ReturnType<typeof setTimeout> | undefined;
        disconnectTimer: ReturnType<typeof setTimeout> | undefined;
    }
}

/** How many fresh native connections one refused answer gets; in 15 of 15 measured refusals the first one took it. */
const MAX_REFUSED_ANSWER_REPLACEMENTS = 3;

/**
 * An empty candidate that names no media section: the one signal that carries a connection's generation before there is a
 * description, and that a build from before D1423 takes too. A browser names the section in the empty candidate it sends
 * at the end of its candidates.
 */
const ANNOUNCEMENT: RTCIceCandidateInit = { candidate: '' };

interface AnswerOfferInput {
    readonly capture: QRtcPeerConnection.NativeSignalCapture;
    readonly signal: Extract<QRtcSignal, { signalType: 'Offer'; }>;
    readonly heldCandidates: readonly QRtcIceCandidateSignal[];
    readonly rollsBackOwnOffer: boolean;
}

/** A signal that met a closed socket, and the refusal it got there. */
interface UnwrittenSignal {
    readonly signal: QRtcSignal;
    readonly refusal: Error;
}

export class QRtcPeerConnection extends RtcNativePeerObservation {
    private readonly MAX_RECONNECT_ATTEMPTS: number = 5;
    /** The wait before the first ICE restart; it doubles each time. */
    private readonly ICE_RESTART_FIRST_WAIT_MS: number = 2_000;
    /** The wait before an unanswered offer is first sent again; it doubles each time (D1504). */
    private readonly OFFER_FIRST_WAIT_MS: number = 3_000;
    private readonly MAX_REPAIR_DELAY_MS: number = 32_000;
    private readonly DISCONNECT_TIMEOUT_MSECS: number = 5000;

    private signalingChain: Promise<void | RtcSignalingDiagnostics.CallerRelease> = Promise.resolve();
    private signalingLifetime = new AbortController();
    private outstandingOfferId: string | undefined;
    private offerResendTimer: ReturnType<typeof setTimeout> | undefined;
    /** What met a closed socket, oldest first, until the socket opens or the native connection it belongs to is closed. */
    private unwrittenSignals: readonly UnwrittenSignal[] = [];
    /**
     * The newest remote connection generation whose Offer or Answer this connection applied. It is kept across
     * `reset()`, so a superseded remote connection's offer stays refused and its candidates dropped while this
     * connection lives.
     */
    private highestAppliedRemoteGeneration: number | undefined;
    /** Whether this page created a data channel on this native connection; a fresh connection would lose it. */
    private hasLocalDataChannel = false;
    /** The offers this native connection answered: a copy of one gets its answer again and is not applied twice. */
    private readonly answeredOfferIds = new Set<string>();

    private readonly configuration: RTCConfiguration;
    public status: QRtcPeerConnection.Status;

    private readonly onDataChannelCallbacks = new Map<string, QRtcOnDataChannelCallback>();
    private readonly onTrackCallbacks = new Map<string, QRtcOnTrackCallback>();
    private readonly onRemoteStreamCallbacks = new Map<string, QRtcOnRemoteStreamCallback>();
    private diagnostics: QRtcPeerConnectionDiagnosticCounters = createInitialDiagnostics();
    private stateCallbacks: QRtcPeerConnection.StateCallbacks = {};

    public readonly signaler: QRtcSignalingSender;
    public readonly input: QRtcPeerConnection.InputDto;
    protected readonly dependencies: QRtcPeerConnection.Dependencies;

    constructor(
        signaler: QRtcSignalingSender,
        input: QRtcPeerConnection.InputDto,
        dependencies: QRtcPeerConnection.Dependencies
    ) {
        super();
        this.signaler = signaler;
        this.input = input;
        this.dependencies = dependencies;
        this.configuration = {
            iceServers: [...this.input.iceCandidates.iceServers]
        };

        this.status = this.toInitialStatus();
    }

    reset(): QRtcPeerConnection.Status {
        this.diagnostics.resetCount++;
        const retired = this.status;
        const binding = this.nativeObservation;
        const final = this.captureNativeRetirement(binding, 'reset');
        if (this.status !== retired) {
            return this.status;
        }
        this.nativeObservation = undefined;
        this.nativeUnavailableReason = 'no-native-object';
        this.status = this.toInitialStatus();
        this.signalingLifetime.abort();
        this.signalingLifetime = new AbortController();
        this.signalingChain = Promise.resolve();
        this.clearOutstandingOffer();
        // The callbacks belong to the session that just ended; a `connect()` this reset re-opens
        // installs its own, and one that never comes must not still reach the previous owner.
        this.stateCallbacks = {};
        this.closePeerConnectionIfPresent(retired);
        if (final && binding) {
            this.publishNativeObservation(final, this.nativeObservationBatch, binding);
        }

        return this.status;
    }

    readDiagnostics(): QRtcPeerConnection.Diagnostics {
        return {
            ...this.diagnostics,
            pendingIceCandidateQueueLength: this.status.iceCandidateQueue.length,
            reconnectAttemptsInFlight: this.status.reconnectAttempts,
            hasReconnectTimer: this.status.reconnectTimer !== undefined
        };
    }

    resetDiagnostics(): void {
        this.diagnostics = createInitialDiagnostics();
    }

    private toInitialStatus(): QRtcPeerConnection.Status {
        return {
            state: QRtcSessionState.Idle,
            pc: undefined,
            localStream: undefined,
            localSenders: new Map<string, RTCRtpSender>(),
            remoteStreams: new Map<string, MediaStream>(),
            mediaPolicy: undefined,
            makingOffer: false,
            ignoreOffer: false,
            canTrickleIceCandidates: undefined,
            iceCandidateQueue: [],
            reconnectAttempts: 0,
            reconnectTimer: undefined,
            disconnectTimer: undefined
        };
    }

    private closePeerConnectionIfPresent(retired: QRtcPeerConnection.Status) {
        if (retired.reconnectTimer) {
            clearTimeout(retired.reconnectTimer);
        }
        if (retired.disconnectTimer) {
            clearTimeout(retired.disconnectTimer);
            this.diagnostics.disconnectTimerClearedCount++;
        }
        if (retired.pc) {
            this.closeNativeConnection(retired.pc);
        }
    }

    private closeNativeConnection(pc: RTCPeerConnection): void {
        this.unwrittenSignals = [];
        pc.onicecandidate = null;
        pc.onnegotiationneeded = null;
        pc.ondatachannel = null;
        pc.onconnectionstatechange = null;
        pc.ontrack = null;
        this.stopTransceivers(pc);
        try {
            if (pc.connectionState !== 'closed') {
                pc.close();
            }
            this.diagnostics.closedPeerConnectionCount++;
        }
        catch (caught) {
            console.error('RTC cleanup failed', toError(caught));
        }
    }

    private stopTransceivers(pc: RTCPeerConnection): void {
        let transceivers: RTCRtpTransceiver[];
        try {
            transceivers = pc.getTransceivers();
        }
        catch (caught) {
            console.error('RTC cleanup failed', toError(caught));
            return;
        }
        for (const transceiver of transceivers) {
            try {
                transceiver.stop();
            }
            catch (caught) {
                console.error('RTC cleanup failed', toError(caught));
            }
        }
    }

    onDataChannelDo(id: string, onDataChannel: QRtcOnDataChannelCallback): QRtcPeerConnection {
        this.onDataChannelCallbacks.set(id, onDataChannel);
        return this;
    }

    removeDataChannelCallbackById(id: string): boolean {
        return this.onDataChannelCallbacks.delete(id);
    }

    onTrackDo(id: string, onTrack: QRtcOnTrackCallback): QRtcPeerConnection {
        this.onTrackCallbacks.set(id, onTrack);
        return this;
    }

    removeOnTrackCallbackById(id: string): boolean {
        return this.onTrackCallbacks.delete(id);
    }

    onRemoteStreamDo(id: string, onRemoteStream: QRtcOnRemoteStreamCallback): QRtcPeerConnection {
        this.onRemoteStreamCallbacks.set(id, onRemoteStream);
        return this;
    }

    removeOnRemoteStreamCallbackById(id: string): boolean {
        return this.onRemoteStreamCallbacks.delete(id);
    }

    connect(callbacks: QRtcPeerConnection.StateCallbacks = {}): void {
        this.diagnostics.connectCallCount++;
        if (this.isOpen() || !this.isReadyToConnect()) {
            this.diagnostics.connectIgnoredCount++;
            return;
        }
        if (this.status.pc) {
            this.reset();
        }
        this.status.state = QRtcSessionState.Connecting;
        this.stateCallbacks = callbacks;
        this.startNativeConnection(new RTCPeerConnection(this.configuration));
    }

    /**
     * Tells the page that makes the first offer that this connection waits for it. If that page still holds a link to an
     * earlier connection of this one, as after a crash, only this tells it so (D1423).
     */
    announce(): void {
        const pc = this.status.pc;
        if (pc && this.isFirstOfferOfOtherPage(pc)) {
            void this.sendIceCandidate(pc, ANNOUNCEMENT);
        }
    }

    private startNativeConnection(pc: RTCPeerConnection): void {
        this.status.pc = pc;
        this.status.canTrickleIceCandidates = null;
        this.hasLocalDataChannel = false;
        this.answeredOfferIds.clear();
        pc.onnegotiationneeded = () => {
            const run = this.signalingChain.then(() => this.sendLocalOffer(pc));
            this.signalingChain = run.catch((caught) => {
                console.error('Signaling chain error', toError(caught));
            });
            return run;
        };
        pc.onicecandidate = (event) => this.sendIceCandidate(pc, event.candidate);
        pc.ondatachannel = (event) => this.notifyDataChannel(pc, event);
        pc.ontrack = (event) => this.notifyTrack(pc, event);
        this.setupStateChangeCallbacks(pc, this.stateCallbacks);
        this.startNativeObservation(pc);
    }

    private async applyDescription(
        pc: RTCPeerConnection,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch,
        apply: () => Promise<void>
    ): Promise<void> {
        const binding = this.nativeBindingFor(pc);
        try {
            await this.captureNativeInvocation(nativeBatch, apply);
            if (this.status.pc === pc) {
                this.status.canTrickleIceCandidates = pc.canTrickleIceCandidates;
            }
            if (binding && !binding.retired) {
                this.observeNativeState(binding, 'transport-attached', nativeBatch);
            }
        }
        catch (caught) {
            if (binding) {
                this.observeDescriptionRejection(binding, () => readRtcNativeErrorFacts(caught), nativeBatch);
            }
            throw caught;
        }
    }

    private async sendLocalOffer(pc: RTCPeerConnection): Promise<void> {
        if (this.status.pc !== pc) {
            return;
        }
        this.diagnostics.negotiationNeededCount++;
        const nativeBatch = this.createNativeOperationBatch();
        try {
            if (this.isFirstOfferOfOtherPage(pc) || this.status.makingOffer || pc.signalingState !== 'stable') {
                this.diagnostics.negotiationSkippedCount++;
                return;
            }
            this.status.makingOffer = true;
            await this.applyDescription(pc, nativeBatch, () => pc.setLocalDescription());
            if (this.status.pc !== pc) {
                return;
            }
            const offerId = this.dependencies.createOfferId();
            this.outstandingOfferId = offerId;
            this.diagnostics.offerCreatedCount++;
            await this.sendOffer(pc, offerId, 1);
        }
        catch (caught) {
            if (this.status.pc === pc) {
                this.notifySignalingFailure(QRtcSignalingType.Offer, toError(caught));
            }
        }
        finally {
            if (this.status.pc === pc) {
                this.status.makingOffer = false;
            }
            this.endNativeObservationBatch(nativeBatch);
        }
    }

    /**
     * Two pages that both make the first offer collide, and the one that gives way throws its own away. So that page waits:
     * the other one creates the data channels and offers anyway (D1422). Its own tracks go into its answer, or into an offer
     * after it, for which the browser asks again.
     */
    private isFirstOfferOfOtherPage(pc: RTCPeerConnection): boolean {
        return this.input.isPolite && !this.hasLocalDataChannel && pc.remoteDescription === null;
    }

    /**
     * Sends the offer, and sends it again until it is answered or taken back. Nothing else repairs a lost offer or
     * answer: `onnegotiationneeded` cannot fire again while the offer is open. The wait for the next copy starts with
     * the send, so exactly the outstanding offer has a timer. A copy carries the candidates gathered by then.
     */
    private async sendOffer(pc: RTCPeerConnection, offerId: string, attempt: number): Promise<void> {
        const description = pc.localDescription;
        if (description?.type !== 'offer') {
            throw new Error('Native RTC offer was not created');
        }
        this.offerResendTimer = setTimeout(() => {
            this.sendOffer(pc, offerId, attempt + 1)
                .catch((caught) => console.warn('RTC offer was not sent again', toError(caught)));
        }, this.toRepairDelayMs(attempt, this.OFFER_FIRST_WAIT_MS));
        await this.sendSignal(pc, {
            signalType: 'Offer',
            offerId,
            ...(attempt > 1 ? { repeated: true as const } : {}),
            connectionGeneration: this.input.connectionGeneration,
            payload: {
                description: { type: 'offer', sdp: description.sdp },
                candidate: null
            }
        });
    }

    /**
     * Sends what met a closed socket, now that it is open. Nothing else sends a candidate again, and two peers behind NATs
     * do not connect without the candidates of both. An offer goes only while it is open. The time of its next copy
     * stays: the server drops what arrives before this page is back in its room.
     */
    sendUnwrittenSignals(): void {
        const pc = this.status.pc;
        const unwritten = this.unwrittenSignals;
        this.unwrittenSignals = [];
        if (!pc) {
            return;
        }
        for (const { signal } of unwritten) {
            if (signal.signalType !== QRtcSignalingType.Offer || signal.offerId === this.outstandingOfferId) {
                this.writeSignal(pc, signal)
                    .catch((caught) => this.reportLostSignal(pc, signal, toError(caught)));
            }
        }
    }

    /** A copy of an offer is no report of its own: the first one either went out or was reported. */
    private reportLostSignal(pc: RTCPeerConnection, signal: QRtcSignal, error: Error): void {
        if (signal.signalType === QRtcSignalingType.Offer && signal.repeated) {
            console.warn('RTC offer was not sent again', error);
        }
        else if (this.status.pc === pc) {
            this.notifySignalingFailure(signal.signalType, error);
        }
    }

    private clearOutstandingOffer(): void {
        clearTimeout(this.offerResendTimer);
        this.outstandingOfferId = undefined;
    }

    private async sendIceCandidate(pc: RTCPeerConnection, candidate: RTCIceCandidateInit | null): Promise<void> {
        if (this.status.pc !== pc || !candidate) {
            return;
        }
        const signal: QRtcSignal = {
            signalType: 'IceCandidate',
            connectionGeneration: this.input.connectionGeneration,
            payload: { description: null, candidate }
        };
        await this.sendSignal(pc, signal)
            .catch((caught) => this.reportLostSignal(pc, signal, toError(caught)));
    }

    /**
     * The peer's own report that a hop is lost, carrying the transport's verdict on the message it
     * lost. A composition that registers no listener keeps only the diagnostic counters.
     */
    private notifySignalingFailure(signalType: QRtcSignalingType, error: Error): void {
        this.stateCallbacks.onSignalingFailed?.({
            peerSessionId: this.input.peerSessionId,
            signalType,
            admission: toQRtcSignalingAdmission(error),
            error
        });
    }

    private async notifyDataChannel(pc: RTCPeerConnection, event: RTCDataChannelEvent): Promise<void> {
        const nativeBatch = this.createNativeOperationBatch();
        try {
            for (const callback of this.onDataChannelCallbacks.values()) {
                if (this.status.pc !== pc) {
                    return;
                }
                try {
                    await this.captureNativeInvocation(nativeBatch, () => callback(event));
                }
                catch (caught) {
                    console.error('RTC data-channel callback failed', toError(caught));
                }
            }
        }
        finally {
            this.endNativeObservationBatch(nativeBatch);
        }
    }

    private async notifyTrack(pc: RTCPeerConnection, event: RTCTrackEvent): Promise<void> {
        if (this.status.pc !== pc) {
            return;
        }
        const stream = event.streams[0];
        if (stream) {
            this.status.remoteStreams.set(stream.id, stream);
            for (const callback of this.onRemoteStreamCallbacks.values()) {
                if (this.status.pc !== pc) {
                    return;
                }
                try {
                    await callback(stream, event);
                }
                catch (caught) {
                    console.error('RTC remote-stream callback failed', toError(caught));
                }
            }
        }
        for (const callback of this.onTrackCallbacks.values()) {
            if (this.status.pc !== pc) {
                return;
            }
            try {
                await callback(event);
            }
            catch (caught) {
                console.error('RTC track callback failed', toError(caught));
            }
        }
    }

    private setupStateChangeCallbacks(pc: RTCPeerConnection, callbacks: QRtcPeerConnection.StateCallbacks) {
        pc.onconnectionstatechange = () => {
            if (this.status.pc !== pc) {
                return;
            }
            switch (pc.connectionState) {
                case 'connected': {
                    this.status.state = QRtcSessionState.Open;
                    this.status.reconnectAttempts = 0;
                    this.clearDisconnectTimer();

                    if (this.status.reconnectTimer) {
                        clearTimeout(this.status.reconnectTimer);
                        this.status.reconnectTimer = undefined;
                    }

                    callbacks.onConnected?.();
                    break;
                }
                case 'disconnected':
                    this.scheduleDisconnectTimer(pc);

                    callbacks.onDisconnected?.();
                    break;
                case 'failed':
                    this.status.state = QRtcSessionState.Failed;
                    this.clearDisconnectTimer();

                    this.scheduleReconnect()
                        .catch((caught) => console.error('Error handling reconnect', toError(caught)));

                    callbacks.onFailed?.();
                    break;
                case 'closed':
                    this.status.state = QRtcSessionState.Closed;
                    this.clearDisconnectTimer();

                    callbacks.onClosed?.(this.input.peerSessionId, 'native-closed');
                    break;
                case 'connecting':
                case 'new':
                    break;
            }
        };
    }

    createDataChannel(
        label: string,
        dataChannelDict?: RTCDataChannelInit
    ): RTCDataChannel {
        const pc = this.status.pc;
        if (!pc) {
            throw new Error('PeerConnection not initialized');
        }

        this.hasLocalDataChannel = true;
        return dataChannelDict === undefined
            ? pc.createDataChannel(label)
            : pc.createDataChannel(label, dataChannelDict);
    }

    async receiveSignal(signal: QRtcSignal): Promise<void> {
        const lifetime = this.signalingLifetime.signal;
        const nativeBatch = this.createNativeOperationBatch();
        const pc = this.status.pc;
        const capture: QRtcPeerConnection.SignalCapture = { pc, nativeIdentity: this.getNativeIdentity(), nativeBatch };
        const application = this.signalingChain
            .then(async () => {
                const current = lifetime.aborted ? undefined : this.toCurrentCapture(capture);
                if (!current) {
                    this.observeNativeSignal(pc ? 'retired-before-application' : 'no-native-peer', capture, signal);
                    return;
                }
                this.observeNativeSignal('application-started', current, signal);
                if (this.status.pc !== current.pc || lifetime.aborted) {
                    this.observeNativeSignal('retired-before-application', current, signal);
                    return;
                }
                try {
                    await this.applySignal(current, signal);
                    const applied = lifetime.aborted ? current : this.toCurrentCapture(capture) ?? current;
                    const binding = this.nativeBindingFor(applied.pc);
                    if (binding && !binding.retired) {
                        this.observeNativeState(binding, 'transport-attached', nativeBatch);
                    }
                    this.observeNativeSignal('application-returned', applied, signal);
                }
                catch (caught) {
                    this.observeNativeSignal('application-threw', current, signal);
                    throw caught;
                }
            });
        const run = new Promise<RtcSignalingDiagnostics.CallerRelease>((resolve, reject) => {
            const retire = () => resolve('lifetime-retired');
            lifetime.addEventListener('abort', retire, { once: true });
            void application.then(() => resolve('application-returned'), reject).then(() => {
                lifetime.removeEventListener('abort', retire);
            });
        });
        this.signalingChain = run.catch((caught) => {
            this.diagnostics.inboundSignalingErrorCount++;
            console.error('Signaling chain error', toError(caught));
        });
        try {
            const release = await run;
            this.observeCallerRelease(release, capture, signal);
        }
        catch (caught) {
            this.observeCallerRelease('application-threw', capture, signal);
            throw caught;
        }
        finally {
            this.endNativeObservationBatch(nativeBatch);
        }
    }

    /**
     * The native connection to apply a signal on. Within one signaling lifetime a refused answer (D1310) or the offer of a
     * new remote connection (D1317) replaces it, and a signal that waited behind that offer belongs to the replacement.
     */
    private toCurrentCapture(
        capture: QRtcPeerConnection.SignalCapture
    ): QRtcPeerConnection.NativeSignalCapture | undefined {
        const pc = this.status.pc;
        if (!capture.pc || !pc) {
            return undefined;
        }
        return { ...capture, pc, nativeIdentity: this.getNativeIdentity() };
    }

    private observeNativeSignal(
        disposition: Exclude<RtcSignalingDiagnostics.NativeDisposition, RtcSignalingDiagnostics.GenerationRefusal>,
        capture: QRtcPeerConnection.SignalCapture,
        signal: QRtcSignal
    ): void {
        const pc = capture.pc;
        recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
            kind: 'native-signal-decision',
            disposition,
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: signal.signalType,
            offerId: signal.signalType === 'IceCandidate' ? undefined : signal.offerId,
            nativeIdentity: capture.nativeIdentity,
            capturedPeerConnection: pc !== undefined,
            currentPeerConnection: pc === undefined ? undefined : this.status.pc === pc,
            offerMatches: undefined,
            signalingState: undefined
        });
    }

    private observeCallerRelease(
        disposition: RtcSignalingDiagnostics.CallerRelease,
        capture: QRtcPeerConnection.SignalCapture,
        signal: QRtcSignal
    ): void {
        const pc = capture.pc;
        recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
            kind: 'signal-caller-release',
            disposition,
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: signal.signalType,
            offerId: signal.signalType === 'IceCandidate' ? undefined : signal.offerId,
            nativeIdentity: capture.nativeIdentity,
            capturedPeerConnection: pc !== undefined,
            currentPeerConnection: pc === undefined ? undefined : this.status.pc === pc
        });
    }

    private observeGenerationRefusal(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: QRtcSignal,
        appliedRemoteGeneration: number
    ): void {
        recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
            kind: 'native-signal-decision',
            disposition: GENERATION_REFUSAL_BY_SIGNAL_TYPE[signal.signalType],
            localSessionId: this.input.sessionId,
            peerSessionId: this.input.peerSessionId,
            signalType: signal.signalType,
            offerId: signal.signalType === 'IceCandidate' ? undefined : signal.offerId,
            nativeIdentity: capture.nativeIdentity,
            capturedPeerConnection: true,
            currentPeerConnection: true,
            offerMatches: undefined,
            signalingState: capture.pc.signalingState,
            connectionGeneration: signal.connectionGeneration,
            appliedRemoteGeneration
        });
    }

    private async applySignal(capture: QRtcPeerConnection.NativeSignalCapture, signal: QRtcSignal): Promise<void> {
        if (signal.signalType === QRtcSignalingType.Answer) {
            await this.applyInboundAnswer(capture, signal);
        }
        else if (signal.signalType === QRtcSignalingType.Offer) {
            await this.applyInboundOffer(capture, signal);
        }
        else {
            await this.applyInboundIceCandidate(capture, signal);
        }
    }

    private async applyInboundAnswer(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: Extract<QRtcSignal, { signalType: 'Answer'; }>
    ): Promise<void> {
        const pc = capture.pc;
        this.diagnostics.inboundAnswerCount++;
        const currentPeerConnection = this.status.pc === pc;
        const offerMatches = signal.offerId === this.outstandingOfferId;
        const signalingState = pc.signalingState;
        if (!currentPeerConnection || !offerMatches || signalingState !== 'have-local-offer') {
            this.diagnostics.staleAnswerIgnoredCount++;
            recordRtcSignalingObservation(this.dependencies.signalingDiagnostics, {
                kind: 'native-signal-decision',
                disposition: 'answer-ineligible',
                localSessionId: this.input.sessionId,
                peerSessionId: this.input.peerSessionId,
                signalType: signal.signalType,
                offerId: signal.offerId,
                nativeIdentity: capture.nativeIdentity,
                capturedPeerConnection: true,
                currentPeerConnection,
                offerMatches,
                signalingState
            });
            return;
        }
        if (this.refuseSupersededDescription(capture, signal)) {
            // The mark refuses that remote runtime for this instance's lifetime; a replacement starts without one.
            void this.stateCallbacks.onClosed?.(this.input.peerSessionId, 'superseded-answer');
            return;
        }
        await this.applyDescription(pc, capture.nativeBatch, () => pc.setRemoteDescription(signal.payload.description));
        this.observeNativeSignal('remote-description-returned', capture, signal);
        if (!(await this.adoptAppliedRemoteGeneration(capture, signal.connectionGeneration))) {
            this.observeNativeSignal('retired-after-remote-description', capture, signal);
            return;
        }
        if (this.status.pc !== pc) {
            this.observeNativeSignal('retired-after-ice-flush', capture, signal);
            return;
        }
        this.clearOutstandingOffer();
        this.status.makingOffer = false;
        this.status.ignoreOffer = false;
    }

    private async applyInboundOffer(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: Extract<QRtcSignal, { signalType: 'Offer'; }>
    ): Promise<void> {
        this.diagnostics.inboundOfferCount++;
        if (this.refuseSupersededDescription(capture, signal)) {
            return;
        }
        if (this.answeredOfferIds.has(signal.offerId)) {
            // Once an offer of this page was answered, the other page no longer waits for this answer.
            if (capture.pc.currentLocalDescription?.type === 'answer') {
                await this.sendAnswer(capture.pc, signal.offerId);
            }
            return;
        }
        const priorGeneration = this.highestAppliedRemoteGeneration;
        const heldCandidates = this.status.iceCandidateQueue;
        // Only an open offer of this page collides. An offer whose answer the browser refused is not one: its copy is taken.
        const collision = this.status.makingOffer || capture.pc.signalingState === 'have-local-offer';
        if (collision) {
            this.diagnostics.offerCollisionCount++;
        }
        this.status.ignoreOffer = !this.input.isPolite && collision;
        if (this.status.ignoreOffer) {
            this.diagnostics.ignoredOfferCollisionCount++;
            this.observeNativeSignal('impolite-offer-ignored', capture, signal);
            return;
        }
        if (collision) {
            this.clearOutstandingOffer();
        }
        const replacedRemote = priorGeneration !== undefined && signal.connectionGeneration > priorGeneration;
        if (priorGeneration === undefined || replacedRemote) {
            this.stateCallbacks.onRemoteConnectionOffered?.();
        }
        const current = this.toOfferCapture(capture, replacedRemote);
        const answer: AnswerOfferInput = {
            capture: current,
            signal,
            heldCandidates,
            rollsBackOwnOffer: collision && current === capture
        };
        if (current === capture) {
            await this.answerOffer(answer);
            return;
        }
        const lifetime = this.signalingLifetime.signal;
        try {
            await this.answerOffer(answer);
        }
        catch (caught) {
            // Once it answered, the next copy of the offer gets the answer that was not sent.
            if (!lifetime.aborted && !this.answeredOfferIds.has(signal.offerId)) {
                // The connection this one replaced is gone, and an established peer has no timeout that would end it.
                void this.stateCallbacks.onClosed?.(this.input.peerSessionId, 'replacement-unanswered');
            }
            throw caught;
        }
    }

    private async answerOffer(input: AnswerOfferInput): Promise<void> {
        const { capture, signal, heldCandidates, rollsBackOwnOffer } = input;
        const pc = capture.pc;
        if (rollsBackOwnOffer) {
            this.diagnostics.politeOfferRollbackCount++;
            await Promise.all([
                this.applyDescription(pc, capture.nativeBatch, () => pc.setLocalDescription({ type: 'rollback' })),
                this.applyDescription(
                    pc,
                    capture.nativeBatch,
                    () => pc.setRemoteDescription(signal.payload.description)
                )
            ]);
            this.observeNativeSignal('rollback-and-remote-description-returned', capture, signal);
        }
        else {
            await this.applyDescription(
                pc,
                capture.nativeBatch,
                () => pc.setRemoteDescription(signal.payload.description)
            );
            this.observeNativeSignal('remote-description-returned', capture, signal);
        }
        if (!(await this.adoptAppliedRemoteGeneration(capture, signal.connectionGeneration))) {
            this.observeNativeSignal('retired-after-remote-description', capture, signal);
            return;
        }
        if (this.status.pc !== pc) {
            this.observeNativeSignal('retired-after-ice-flush', capture, signal);
            return;
        }
        const answered = await this.applyLocalAnswer(capture, signal, heldCandidates);
        this.observeNativeSignal('local-answer-description-returned', answered, signal);
        if (this.status.pc !== answered.pc) {
            this.observeNativeSignal('retired-after-local-description', answered, signal);
            return;
        }
        this.status.makingOffer = false;
        this.status.ignoreOffer = false;
        this.answeredOfferIds.add(signal.offerId);
        await this.sendAnswer(answered.pc, signal.offerId);
    }

    /**
     * The native connection to take an offer on. One that took the offer of another remote connection before can finish its
     * ICE with the new one and never its DTLS, so the new remote connection gets a fresh one (D1317). An offer of the same
     * remote connection, as for an ICE restart, stays on it.
     */
    private toOfferCapture(
        capture: QRtcPeerConnection.NativeSignalCapture,
        replacedRemote: boolean
    ): QRtcPeerConnection.NativeSignalCapture {
        const tookEarlierOffer = replacedRemote && capture.pc.remoteDescription !== null;
        return tookEarlierOffer && !this.hasLocalDataChannel ? this.replaceNativeConnection(capture) : capture;
    }

    /**
     * Chromium now and then refuses an answer because the native connection has no DTLS identity. That connection never
     * gets one, while a fresh one takes the same offer at once (D1310). The offering page waits for the answer alone, so
     * it notices nothing.
     */
    private async applyLocalAnswer(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: Extract<QRtcSignal, { signalType: 'Offer'; }>,
        heldCandidates: readonly QRtcIceCandidateSignal[]
    ): Promise<QRtcPeerConnection.NativeSignalCapture> {
        const lifetime = this.signalingLifetime.signal;
        try {
            return await this.answerOnUsableConnection(capture, signal, heldCandidates);
        }
        catch (caught) {
            if (!lifetime.aborted) {
                this.notifySignalingFailure(QRtcSignalingType.Answer, toError(caught));
            }
            throw caught;
        }
    }

    private async answerOnUsableConnection(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: Extract<QRtcSignal, { signalType: 'Offer'; }>,
        heldCandidates: readonly QRtcIceCandidateSignal[]
    ): Promise<QRtcPeerConnection.NativeSignalCapture> {
        let current = capture;
        for (let replacements = 0;; replacements++) {
            const { pc, nativeBatch } = current;
            try {
                await this.applyDescription(pc, nativeBatch, () => pc.setLocalDescription());
                return current;
            }
            catch (caught) {
                // The peer knows nothing of a connection that never answered, so a fresh one takes its place unnoticed.
                const isReplaceable = this.status.pc === pc && pc.currentLocalDescription === null &&
                    !this.hasLocalDataChannel;
                if (!isReplaceable || replacements === MAX_REFUSED_ANSWER_REPLACEMENTS) {
                    throw caught;
                }
            }
            current = this.replaceNativeConnection(current);
            await this.applyOfferAgain(current, signal, heldCandidates);
        }
    }

    private replaceNativeConnection(
        refused: QRtcPeerConnection.NativeSignalCapture
    ): QRtcPeerConnection.NativeSignalCapture {
        const pc = new RTCPeerConnection(this.configuration);
        const { localStream } = this.status;
        const sentTracks = [...this.status.localSenders.values()].flatMap(({ track }) => track ?? []);
        const binding = this.nativeObservation;
        const final = this.captureNativeRetirement(binding, 'replacement');
        this.nativeObservation = undefined;
        this.startNativeConnection(pc);
        this.closeNativeConnection(refused.pc);
        if (final && binding) {
            this.publishNativeObservation(final, this.nativeObservationBatch, binding);
        }
        this.clearDisconnectTimer();
        clearTimeout(this.status.reconnectTimer);
        this.status.reconnectTimer = undefined;
        this.status.reconnectAttempts = 0;
        this.status.state = QRtcSessionState.Connecting;
        this.status.makingOffer = false;
        this.status.remoteStreams.clear();
        this.status.localSenders.clear();
        if (localStream) {
            for (const track of sentTracks) {
                this.addLocalTrack(pc, track, localStream);
            }
        }
        if (this.status.mediaPolicy) {
            this.applyMediaPolicy(this.status.mediaPolicy);
        }
        return { ...refused, pc, nativeIdentity: this.getNativeIdentity() };
    }

    private async applyOfferAgain(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: Extract<QRtcSignal, { signalType: 'Offer'; }>,
        heldCandidates: readonly QRtcIceCandidateSignal[]
    ): Promise<void> {
        const { pc, nativeBatch } = capture;
        this.status.iceCandidateQueue = [...heldCandidates];
        await this.applyDescription(pc, nativeBatch, () => pc.setRemoteDescription(signal.payload.description));
        this.observeNativeSignal('remote-description-returned', capture, signal);
        await this.adoptAppliedRemoteGeneration(capture, signal.connectionGeneration);
    }

    private refuseSupersededDescription(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: Exclude<QRtcSignal, QRtcIceCandidateSignal>
    ): boolean {
        const appliedRemoteGeneration = this.highestAppliedRemoteGeneration;
        if (appliedRemoteGeneration === undefined || signal.connectionGeneration >= appliedRemoteGeneration) {
            return false;
        }
        this.observeGenerationRefusal(capture, signal, appliedRemoteGeneration);
        return true;
    }

    /**
     * Records the generation of a description just applied as the mark, which it can only raise because a lower one
     * was refused, and, while its native connection is current, releases the candidates held for it. Answers whether
     * the native connection was still current.
     */
    private async adoptAppliedRemoteGeneration(
        capture: QRtcPeerConnection.NativeSignalCapture,
        connectionGeneration: number
    ): Promise<boolean> {
        this.highestAppliedRemoteGeneration = connectionGeneration;
        if (this.status.pc !== capture.pc) {
            return false;
        }
        await this.flushIceCandidates(capture, connectionGeneration);
        return true;
    }

    private async flushIceCandidates(
        capture: QRtcPeerConnection.NativeSignalCapture,
        appliedRemoteGeneration: number
    ): Promise<void> {
        const { pc, nativeBatch } = capture;
        const release = resolveRtcHeldIceCandidateRelease(this.status.iceCandidateQueue, appliedRemoteGeneration);
        this.status.iceCandidateQueue = [...release.held];
        for (const signal of release.superseded) {
            this.observeGenerationRefusal(capture, signal, appliedRemoteGeneration);
        }
        const binding = this.nativeBindingFor(pc);
        const operationOrdinal = binding ? ++this.nativeOperationOrdinal : 0;
        await flushRtcIceCandidateQueue({
            readCandidateError: binding
                ? (caught) => captureNativeErrorFacts(binding, () => readRtcNativeErrorFacts(caught))
                : undefined,
            onCandidateObservation: binding
                ? (observation) =>
                    this.observeCandidateApplication(
                        { binding, operationOrdinal, source: 'queue-drain', nativeBatch },
                        observation
                    )
                : undefined,
            queue: [...release.applied],
            peerConnection: {
                addIceCandidate: (candidate) =>
                    this.captureNativeInvocation(nativeBatch, () => pc.addIceCandidate(candidate))
            },
            onCandidateAdded: () => {
                if (this.status.pc === pc) {
                    this.diagnostics.addedIceCandidateCount++;
                    this.diagnostics.flushedIceCandidateCount++;
                }
            }
        });
    }

    private holdIceCandidate(capture: QRtcPeerConnection.NativeSignalCapture, signal: QRtcIceCandidateSignal): void {
        const held = computeHeldRtcIceCandidates(this.status.iceCandidateQueue, signal);
        this.status.iceCandidateQueue = [...held.retained];
        this.diagnostics.queuedIceCandidateCount++;
        this.observeNativeSignal('ice-queued', capture, signal);
        for (const displaced of held.displaced) {
            this.observeNativeSignal('ice-displaced', capture, displaced);
        }
    }

    /**
     * The answer is the inbound chain's only outbound hop. A failed one is reported as a failed offer
     * is, and still rejects, because the inbound chain owns the log and the counter for what it could
     * not complete.
     */
    private async sendAnswer(pc: RTCPeerConnection, offerId: string): Promise<void> {
        try {
            const description = pc.currentLocalDescription;
            if (description?.type !== 'answer') {
                throw new Error('Native RTC answer was not created');
            }
            await this.sendSignal(pc, {
                signalType: 'Answer',
                offerId,
                connectionGeneration: this.input.connectionGeneration,
                payload: {
                    description: { type: 'answer', sdp: description.sdp },
                    candidate: null
                }
            });
        }
        catch (caught) {
            if (this.status.pc === pc) {
                this.notifySignalingFailure(QRtcSignalingType.Answer, toError(caught));
            }
            throw caught;
        }
    }

    private async applyInboundIceCandidate(
        capture: QRtcPeerConnection.NativeSignalCapture,
        signal: QRtcIceCandidateSignal
    ): Promise<void> {
        const pc = capture.pc;
        this.diagnostics.inboundIceCandidateCount++;
        const appliedRemoteGeneration = pc.remoteDescription ? this.highestAppliedRemoteGeneration : undefined;
        if (isAnnouncement(signal.payload.candidate)) {
            this.takeAnnouncement(signal, appliedRemoteGeneration);
            return;
        }
        // Held even while a colliding offer is ignored: the remote connection may yet answer this side's offer.
        if (appliedRemoteGeneration === undefined) {
            this.holdIceCandidate(capture, signal);
            return;
        }
        const admission = resolveRtcIceCandidateAdmission(signal.connectionGeneration, appliedRemoteGeneration);
        if (admission === 'hold') {
            this.holdIceCandidate(capture, signal);
            return;
        }
        if (admission === 'supersede') {
            this.observeGenerationRefusal(capture, signal, appliedRemoteGeneration);
            return;
        }
        if (this.status.ignoreOffer) {
            this.diagnostics.ignoredIceCandidateForIgnoredOfferCount++;
            this.observeNativeSignal('ice-ignored', capture, signal);
            return;
        }
        try {
            await this.applyNativeCandidate(pc, signal.payload.candidate, capture.nativeBatch);
            this.observeNativeSignal('ice-added', capture, signal);
            if (this.status.pc === pc) {
                this.diagnostics.addedIceCandidateCount++;
            }
        }
        catch (caught) {
            const error = toError(caught);
            if (this.status.pc === pc && !this.status.ignoreOffer) {
                throw error;
            }
        }
    }

    /**
     * The other page's connection waits for this page's first offer (D1423). A link to an earlier connection of that page
     * ends here, and its owner dials again, as after a superseded answer. Before there is a link, this page's offer
     * normally reaches the waiting connection anyway.
     */
    private takeAnnouncement(signal: QRtcIceCandidateSignal, appliedRemoteGeneration: number | undefined): void {
        if (
            !this.input.isPolite && appliedRemoteGeneration !== undefined &&
            signal.connectionGeneration > appliedRemoteGeneration
        ) {
            void this.stateCallbacks.onClosed?.(this.input.peerSessionId, 'superseded-remote');
        }
    }

    private async applyNativeCandidate(
        pc: RTCPeerConnection,
        candidate: RTCIceCandidateInit,
        nativeBatch: QRtcPeerConnection.NativeObservationBatch
    ): Promise<void> {
        const binding = this.nativeBindingFor(pc);
        const operation = binding
            ? { binding, operationOrdinal: ++this.nativeOperationOrdinal, source: 'direct' as const, nativeBatch }
            : undefined;
        let submitted = false;
        try {
            const addition = this.captureNativeInvocation(nativeBatch, () => pc.addIceCandidate(candidate));
            submitted = true;
            if (operation) {
                this.observeCandidateApplication(operation, { candidate, index: 0, stage: 'submitted' });
            }
            await addition;
        }
        catch (caught) {
            if (operation && !submitted) {
                this.observeCandidateApplication(operation, { candidate, index: 0, stage: 'submitted' });
            }
            if (operation) {
                this.observeCandidateApplication(operation, {
                    candidate,
                    index: 0,
                    stage: 'rejected',
                    error: captureNativeErrorFacts(operation.binding, () => readRtcNativeErrorFacts(caught))
                });
            }
            throw caught;
        }
        if (operation) {
            this.observeCandidateApplication(operation, { candidate, index: 0, stage: 'returned' });
        }
    }

    async scheduleReconnect(): Promise<void> {
        const pc = this.status.pc;
        if (!pc) {
            return;
        }
        if (this.status.reconnectAttempts >= this.MAX_RECONNECT_ATTEMPTS) {
            this.diagnostics.reconnectExhaustedCount++;
            console.warn(`RTC reconnect exhausted after ${this.status.reconnectAttempts} attempts`);
            this.reset();
            return;
        }
        if (this.status.reconnectTimer) {
            this.diagnostics.reconnectTimerAlreadyActiveCount++;
            return;
        }
        this.status.reconnectAttempts++;
        this.diagnostics.reconnectAttemptCount++;
        this.status.reconnectTimer = setTimeout(
            () => this.restartIceAfterBackoff(pc),
            this.toRepairDelayMs(this.status.reconnectAttempts, this.ICE_RESTART_FIRST_WAIT_MS)
        );
    }

    private toRepairDelayMs(attempt: number, firstWaitMs: number): number {
        return toExponentialBackoffMs(attempt, this.MAX_REPAIR_DELAY_MS, firstWaitMs);
    }

    private restartIceAfterBackoff(pc: RTCPeerConnection): void {
        if (this.status.pc !== pc) {
            return;
        }
        this.status.reconnectTimer = undefined;
        this.signalingChain = this.signalingChain.then(() => {
            if (this.status.pc !== pc) {
                return;
            }
            if (this.isConnectedOrInProgress(pc)) {
                this.diagnostics.iceRestartSkippedConnectedCount++;
                this.status.reconnectAttempts = 0;
                return;
            }
            pc.restartIce();
            this.diagnostics.iceRestartCount++;
        }).catch((caught) => {
            console.error('Error during reconnect:', toError(caught));
        });
    }

    private isConnectedOrInProgress(pc: RTCPeerConnection | undefined): boolean {
        return pc !== undefined && (
            pc.connectionState === 'connected' ||
            pc.connectionState === 'connecting' ||
            pc.connectionState === 'new'
        );
    }

    private async sendSignal(pc: RTCPeerConnection, signal: QRtcSignal): Promise<void> {
        this.recordOutboundSignal(signal.signalType);
        await this.writeSignal(pc, signal);
    }

    /** Fails for a signal that is lost. One that meets a closed socket is kept until the socket opens. */
    private async writeSignal(pc: RTCPeerConnection, signal: QRtcSignal): Promise<void> {
        try {
            await this.signaler.send({
                channel: QRtcSignalingChannel.RtcSignal,
                type: QRtcSignalingMsgType.Signal,
                fromId: this.input.sessionId,
                toId: this.input.peerSessionId,
                sessionId: this.input.sessionId,
                token: this.input.token,
                ...signal
            });
        }
        catch (caught) {
            const error = toError(caught);
            if (this.status.pc === pc && isNoRoute(toQRtcSignalingAdmission(error))) {
                this.keepUnwritten(pc, { signal, refusal: error });
                return;
            }
            this.diagnostics.outboundSignalingErrorCount++;
            throw caught;
        }
    }

    /**
     * A copy of a kept offer is not kept: the candidates it carries beyond the first are kept behind that one. What falls
     * out over the bound is lost.
     */
    private keepUnwritten(pc: RTCPeerConnection, unwritten: UnwrittenSignal): void {
        const { signal } = unwritten;
        const isKeptOffer = signal.signalType === QRtcSignalingType.Offer &&
            this.unwrittenSignals.some(({ signal: kept }) =>
                kept.signalType === QRtcSignalingType.Offer && kept.offerId === signal.offerId
            );
        if (isKeptOffer) {
            return;
        }
        const { retained, displaced } = retainNewest(
            [...this.unwrittenSignals, unwritten],
            MAX_HELD_RTC_ICE_CANDIDATES
        );
        this.unwrittenSignals = retained;
        for (const lost of displaced) {
            this.diagnostics.outboundSignalingErrorCount++;
            this.reportLostSignal(pc, lost.signal, lost.refusal);
        }
    }

    private recordOutboundSignal(signalType: QRtcSignalingType): void {
        switch (signalType) {
            case QRtcSignalingType.Offer:
                this.diagnostics.outboundOfferCount++;
                break;
            case QRtcSignalingType.Answer:
                this.diagnostics.outboundAnswerCount++;
                break;
            case QRtcSignalingType.IceCandidate:
                this.diagnostics.outboundIceCandidateCount++;
                break;
        }
    }

    isOpen() {
        return this.status.state === QRtcSessionState.Open;
    }

    isReadyToConnect() {
        return this.status.state === QRtcSessionState.Idle ||
            this.status.state === QRtcSessionState.Failed ||
            this.status.state === QRtcSessionState.Closed;
    }

    private scheduleDisconnectTimer(pc: RTCPeerConnection): void {
        if (this.status.disconnectTimer) {
            this.diagnostics.disconnectTimerAlreadyActiveCount++;
            return;
        }

        this.diagnostics.disconnectTimerScheduledCount++;
        this.status.disconnectTimer = setTimeout(
            () => {
                if (this.status.pc !== pc) {
                    return;
                }
                this.status.disconnectTimer = undefined;
                this.diagnostics.disconnectTimerFiredCount++;
                if (pc.connectionState === 'disconnected') {
                    this.scheduleReconnect()
                        .catch((caught) => console.error('Error handling reconnect', toError(caught)));
                }
            },
            this.DISCONNECT_TIMEOUT_MSECS
        );
    }

    private clearDisconnectTimer(): void {
        if (this.status.disconnectTimer) {
            clearTimeout(this.status.disconnectTimer);
            this.status.disconnectTimer = undefined;
            this.diagnostics.disconnectTimerClearedCount++;
        }
    }

    async setLocalMediaStream(stream: MediaStream): Promise<void> {
        const pc = this.status.pc;
        if (!pc) {
            throw new Error('PeerConnection not initialized');
        }

        this.status.localStream = stream;

        // Add or replace tracks per kind (audio/video). ReplaceTrack supports device switching.
        for (const track of stream.getTracks()) {
            const key = track.kind;
            const sender = this.status.localSenders.get(key);

            if (sender) {
                await sender.replaceTrack(track);
                if (this.status.pc !== pc) {
                    return;
                }
            }
            else {
                this.addLocalTrack(pc, track, stream);
            }
        }

        if (this.status.mediaPolicy) {
            this.applyMediaPolicy(this.status.mediaPolicy);
        }
    }

    private addLocalTrack(pc: RTCPeerConnection, track: MediaStreamTrack, stream: MediaStream): void {
        this.status.localSenders.set(track.kind, pc.addTrack(track, stream));
    }

    setLocalAudioEnabled(enabled: boolean): void {
        const stream = this.status.localStream;
        if (!stream) {
            return;
        }

        for (const track of stream.getAudioTracks()) {
            track.enabled = enabled;
        }
    }

    setLocalVideoEnabled(enabled: boolean): void {
        const stream = this.status.localStream;
        if (!stream) {
            return;
        }

        for (const track of stream.getVideoTracks()) {
            track.enabled = enabled;
        }
    }

    stopLocalMedia(kind: 'audio' | 'video' | 'all'): void {
        const stream = this.status.localStream;
        if (!stream) {
            return;
        }

        const tracks = kind === 'all'
            ? stream.getTracks()
            : kind === 'audio'
            ? stream.getAudioTracks()
            : stream.getVideoTracks();

        for (const track of tracks) {
            try {
                track.stop();
            }
            catch {
                // ignore
            }
        }
    }

    applyMediaPolicy(policy: QRtcMediaPolicy): void {
        this.status.mediaPolicy = policy;
        const pc = this.status.pc;
        if (pc) {
            applyRtcMediaPolicy(pc, policy);
        }
    }
}

function isNoRoute(admission: QRtcSignalingAdmission): boolean {
    return admission.outcome === 'rejected' && admission.verdict.kind === 'unroutable' &&
        admission.verdict.reason === 'no-route';
}

function isAnnouncement(candidate: RTCIceCandidateInit): boolean {
    return candidate.candidate === '' && (candidate.sdpMid ?? candidate.sdpMLineIndex ?? null) === null;
}

function createInitialDiagnostics(): QRtcPeerConnectionDiagnosticCounters {
    return {
        connectCallCount: 0,
        connectIgnoredCount: 0,
        resetCount: 0,
        closedPeerConnectionCount: 0,
        negotiationNeededCount: 0,
        negotiationSkippedCount: 0,
        offerCreatedCount: 0,
        inboundOfferCount: 0,
        inboundAnswerCount: 0,
        inboundIceCandidateCount: 0,
        staleAnswerIgnoredCount: 0,
        offerCollisionCount: 0,
        ignoredOfferCollisionCount: 0,
        politeOfferRollbackCount: 0,
        outboundOfferCount: 0,
        outboundAnswerCount: 0,
        outboundIceCandidateCount: 0,
        queuedIceCandidateCount: 0,
        addedIceCandidateCount: 0,
        flushedIceCandidateCount: 0,
        ignoredIceCandidateForIgnoredOfferCount: 0,
        reconnectAttemptCount: 0,
        reconnectTimerAlreadyActiveCount: 0,
        reconnectExhaustedCount: 0,
        iceRestartCount: 0,
        iceRestartSkippedConnectedCount: 0,
        disconnectTimerScheduledCount: 0,
        disconnectTimerAlreadyActiveCount: 0,
        disconnectTimerClearedCount: 0,
        disconnectTimerFiredCount: 0,
        outboundSignalingErrorCount: 0,
        inboundSignalingErrorCount: 0
    };
}
