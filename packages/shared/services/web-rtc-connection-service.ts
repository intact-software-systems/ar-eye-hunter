import type { ALMessage } from '../al-contracts/al-contract.ts';
import { IceConfig, PeerId } from '../api/api-config.ts';
import { AsyncCommand, type AsyncCommandTimeoutEvent } from '../cache/AsyncCommand.ts';
import { PullPushCommand } from '../cache/PullPushCommand.ts';
import { Either } from '../resilience/Either.ts';
import type { Timers } from '../resilience/timers.ts';
import { toError } from '../resilience/to-error.ts';
import type { TransportFaultPort } from '../transport-faults/transport-fault-port.ts';
import {
    decodeRtcSignal,
    decodeRtcSignalingEnvelope
} from '../webrtc/decode-rtc-signaling-message.ts';
import { HeldInboundRtcSignals } from '../webrtc/held-inbound-rtc-signals.ts';
import {
    DEFAULT_RTC_DATA_CHANNEL_OPEN_TIMEOUT_MS,
    QRtcDataChannel,
    type RtcDataChannelFlowControlPolicy,
    type RtcDataChannelHealth
} from '../webrtc/qrtc-data-channel.ts';
import { QRtcMediaChannel } from '../webrtc/qrtc-media-channel.ts';
import { QRtcPeerConnection } from '../webrtc/qrtc-peer-connection.ts';
import {
    QRtcSignalingMessage,
    QRtcSignalingTransport,
    QRtcSignalingTransportCallbacks,
    QRtcSignalingType
} from '../webrtc/qrtc-signaling-contracts.ts';
import {
    recordRtcSignalTransport,
    type RtcSignalingDiagnostics
} from '../webrtc/rtc-signaling-diagnostics.ts';
import {
    toPeerLaneOpenResultFromError,
    waitForRtcPeerLane,
    type OpenPeerLane
} from '../webrtc/wait-for-rtc-peer-lane.ts';
import { RtcFailedOfferRelease } from './rtc-connection/rtc-failed-offer-release.ts';
import { RtcPeerAdmission, type InboundSignalAdmission } from './rtc-connection/rtc-peer-admission.ts';
import { RtcServiceObservations, type PeerEntry } from './rtc-connection/rtc-service-observations.ts';
import {
    RTC_CONNECT_ATTEMPT_BUDGET_EXHAUSTED_REASON,
    RtcPeerConnectionAttemptBudget
} from './rtc-peer-connection-attempt-budget.ts';

export const DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY: WebRtcConnectionService.PeerEstablishmentTimeoutPolicy =
    {
        enabled: false,
        timeoutMs: 30_000
    };

export const DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY:
    WebRtcConnectionService.PeerConnectionAttemptBudgetPolicy = {
        enabled: false,
        maxAttempts: 6,
        maxTotalDurationMs: 180_000,
        cooldownMs: 30_000
    };

/** A refused offer's setup is released at once, a further one for the same peer after 1, 2, then 4 s. */
const FAILED_OFFER_RELEASE_BACKOFF = { baseMs: 1_000, maxMs: 4_000 } as const;
export const DEFAULT_WEB_RTC_MAX_PEER_CONNECTIONS = 10;

export interface RtcDataChannelLaneConfig {
    readonly id: string;
    readonly label: string;
    readonly init?: RTCDataChannelInit;
    readonly binaryType?: BinaryType;
    readonly flowControl?: RtcDataChannelFlowControlPolicy;
}

export const DEFAULT_RTC_DATA_CHANNEL_LANE_ID = 'reliable';

export interface RtcPeerChannelHealth {
    readonly peerId: PeerId;
    readonly laneId: string;
    readonly channel: RtcDataChannelHealth;
}

export interface RtcPeerHealth {
    readonly peerId: PeerId;
    readonly channels: readonly RtcPeerChannelHealth[];
}

type ComputedPeerConnection = Readonly<
    | {
        decision: 'use-peer';
        peer: WebRtcConnectionService.Peer;
        shouldConnect: boolean;
        outcome: WebRtcConnectionService.PeerConnectionEnsureOutcome;
    }
    | {
        decision: 'deny';
        reason?: string;
    }
    | {
        decision: 'connect-exhausted';
        event: WebRtcConnectionService.PeerConnectionAttemptExhaustedEvent;
    }
>;

type UsablePeerConnection = Extract<ComputedPeerConnection, { decision: 'use-peer'; }>;

export namespace WebRtcConnectionService {
    export interface NativeChannelHandle {
        readonly channel: QRtcDataChannel;
        readonly dc: RTCDataChannel;
    }
    export interface Peer {
        peerId: PeerId;
        connection: QRtcPeerConnection;
        channel: QRtcDataChannel;
        channels: ReadonlyMap<string, QRtcDataChannel>;
        media: QRtcMediaChannel;
    }

    export interface Dependencies extends QRtcPeerConnection.Dependencies {
        readonly faultPort: TransportFaultPort;
        readonly nowEpochMs: () => number;
        /** The time its data channels judge a send's deadline by (`QRtcDataChannel.Clocks`). */
        readonly readServerExpiryEpochMs: QRtcDataChannel.Clocks['readServerExpiryEpochMs'];
        /**
         * The generation of its first connection; each later one is one higher. A later service of the same session must
         * start above every generation this one gives, or the session's peers refuse its connections as older ones.
         */
        readonly firstConnectionGeneration: number;
        /**
         * Elapsed time, which a change of the device's clock does not move. It times the backed-off release of a setup
         * whose offer failed (decision RTC2) and how long a refused peer's signal is held.
         */
        readonly timers: Timers;
        readonly peerAdmission: PeerAdmission;
    }

    export interface InputDto {
        readonly sessionId: string;
        readonly token: string;
        readonly iceCandidates: IceConfig;
        readonly dataChannelName: string;
        readonly dataChannelLanes?: readonly RtcDataChannelLaneConfig[];
        readonly rtcSignalingTopicId: string;
        readonly peerEstablishmentTimeout?: PeerEstablishmentTimeoutPolicy;
        readonly peerConnectionAttemptBudget?: PeerConnectionAttemptBudgetPolicy;
        readonly maxPeerConnections?: number;
    }

    export interface PeerEstablishmentTimeoutPolicy {
        readonly enabled: boolean;
        readonly timeoutMs: number;
    }

    export interface PeerEstablishmentTimeoutEvent {
        readonly peerId: PeerId;
        readonly timeoutMs: number;
        readonly startedAtEpochMs: number;
        readonly timedOutAtEpochMs: number;
        readonly reason: 'peer-establishment-timeout';
    }

    export interface PeerConnectionAttemptBudgetPolicy {
        readonly enabled: boolean;
        readonly maxAttempts: number;
        readonly maxTotalDurationMs: number;
        readonly cooldownMs: number;
    }

    export interface PeerConnectionAttemptDiagnostics {
        readonly peerId: PeerId;
        readonly attempts: number;
        readonly firstAttemptAtEpochMs: number;
        readonly lastAttemptAtEpochMs: number;
        readonly maxAttempts: number;
        readonly maxTotalDurationMs: number;
        readonly cooldownMs: number;
        readonly exhaustedAtEpochMs?: number;
        readonly retryAfterEpochMs?: number;
    }

    export interface PeerConnectionAttemptExhaustedEvent extends PeerConnectionAttemptDiagnostics {
        exhaustedAtEpochMs: number;
        retryAfterEpochMs: number;
        readonly reason: 'peer-connection-attempt-budget-exhausted';
    }

    export interface PeerConnectionAttemptBudgetDiagnostics {
        readonly consumedCount: number;
        readonly resetOnSuccessCount: number;
        readonly resetOnRemovalCount: number;
        readonly cooldownExpiredClearCount: number;
        readonly exhaustedCount: number;
    }

    export interface PeerSetupInFlight {
        readonly phase: 'in-flight';
        readonly peerId: PeerId;
        readonly startedAtEpochMs: number;
    }

    export interface PeerSetupEstablished {
        readonly phase: 'established';
        readonly peerId: PeerId;
        readonly startedAtEpochMs: number;
        readonly establishedAtEpochMs: number;
    }

    /**
     * One RTC setup: from the native connection attempt this service started
     * until the peer first reports open (product decision 18). A later repair
     * cycle on the same peer is the connection's own reconnect state, never a
     * second setup; removal ends the setup whether or not it was established.
     */
    export type PeerSetup =
        | PeerSetupInFlight
        | PeerSetupEstablished;

    export type PeerConnectionEnsureOutcome =
        | 'setup-started'
        | 'setup-in-flight'
        | 'setup-established';

    export interface PeerConnectionEnsured {
        readonly peer: WebRtcConnectionService.Peer;
        readonly outcome: PeerConnectionEnsureOutcome;
    }

    export type PeerConnectionLeft = Readonly<
        | {
            kind: 'self';
            peerId: PeerId;
        }
        | {
            kind: 'dial-denied';
            peerId: PeerId;
            reason?: string;
        }
        | {
            kind: 'connect-failed';
            peerId: PeerId;
            error: Error;
            /** True when this call created the peer and the same failure ended its setup. */
            startedSetup: boolean;
        }
        | {
            kind: 'connect-exhausted';
            peerId: PeerId;
            event: PeerConnectionAttemptExhaustedEvent;
            error: Error;
        }
        | {
            kind: 'signal-handle-failed';
            peerId: PeerId;
            error: Error;
        }
    >;

    export type PeerConnectionResult = Either<PeerConnectionLeft, PeerConnectionEnsured>;

    export type PeerLaneOpenStatus =
        | 'open'
        | 'timeout'
        | 'aborted'
        | 'self'
        | 'connect-failed'
        | 'exhausted'
        | 'no-peer'
        | 'no-lane'
        | 'closed'
        | 'failed';

    export interface PeerLaneOpenOptions {
        readonly isInitiator?: boolean;
        readonly timeoutMs?: number;
        readonly signal?: AbortSignal;
        readonly cleanupOnFailure?: boolean;
    }

    export interface PeerLaneOpenResult {
        readonly status: PeerLaneOpenStatus;
        readonly peerId: PeerId;
        readonly laneId: string;
        readonly peer?: WebRtcConnectionService.Peer;
        readonly channel?: QRtcDataChannel;
        readonly error?: Error;
    }

    export interface RemovePeerOptions {
        readonly resetAttemptBudget?: boolean;
    }

    /** The service's own peer facts, passed with each connection-cap decision. The service passes itself. */
    export interface AdmissionPeers {
        knownPeerIds(): readonly PeerId[];
        peerIdsWithNoReconnectableLanes(): readonly PeerId[];
    }

    /** Only the deciding calls receive this one. */
    export interface ClosableAdmissionPeers extends AdmissionPeers {
        disconnectPeer(peerId: PeerId, options: RemovePeerOptions): boolean;
    }

    export type PeerCreationDecision =
        | boolean
        | 'allow'
        | 'deny'
        | Readonly<{
            decision: 'allow' | 'deny';
            reason?: string;
        }>;

    /** It names no reason: a refused signal is held or dropped, and nobody waits for an answer. */
    export type InboundPeerCreationDecision = boolean | 'allow' | 'deny' | 'retry';

    export interface PeerLifecycleCallback {
        onCreated(peer: WebRtcConnectionService.Peer): void;

        onDeleted(peer: WebRtcConnectionService.Peer): void;

        onEstablished?(
            peer: WebRtcConnectionService.Peer,
            setup: PeerSetupEstablished
        ): void;

        /** The native connection of an established peer reports connected: a lane opened first, or a failed link is back. */
        onConnectedAfterEstablished?(peer: WebRtcConnectionService.Peer): void;

        onConnectTimeout?(
            peer: WebRtcConnectionService.Peer,
            event: PeerEstablishmentTimeoutEvent
        ): void;

        onConnectExhausted?(
            event: PeerConnectionAttemptExhaustedEvent
        ): void;

        /** A signal the peer could not hand to the transport; a lost setup offer then removes that peer. */
        onSignalingFailed?(peer: WebRtcConnectionService.Peer, failure: QRtcPeerConnection.SignalingFailure): void;
    }

    export interface InboundAdmissionInput {
        readonly peerId: PeerId;
        readonly signalType: QRtcSignalingMessage['signalType'];
        readonly message: QRtcSignalingMessage;
    }

    export interface OutboundAdmissionInput {
        readonly peerId: PeerId;
    }

    /**
     * Which new peers the service creates, and when it takes an offer to a peer it has; the service passes itself as
     * `peers` with each decision about a new inbound peer.
     */
    export interface PeerAdmission {
        /** Whether an offer to a peer the service has is taken now; a `retry` holds it until an answer can be sent. */
        readonly decideOfferToKnownPeer: (signal: InboundAdmissionInput) => InboundPeerCreationDecision;
        /** Below the cap: whether a new peer's signal creates it; a `retry` holds the signal. */
        readonly decideInbound: (
            signal: InboundAdmissionInput,
            peers: ClosableAdmissionPeers
        ) => InboundPeerCreationDecision;
        /** At a full cap: an `allow` admits only once it has freed a slot; a `retry` holds the signal. */
        readonly decideInboundAtCap: (
            signal: InboundAdmissionInput,
            peers: ClosableAdmissionPeers
        ) => InboundPeerCreationDecision;
        /** Whether `decideInboundAtCap` would admit the signal now, with no side effect: a held signal is released only then. */
        readonly wouldAdmitInboundAtCap: (signal: InboundAdmissionInput, peers: AdmissionPeers) => boolean;
        readonly decideOutbound: (dial: OutboundAdmissionInput) => PeerCreationDecision;
    }
}

export class WebRtcConnectionService {
    private readonly admission: RtcPeerAdmission;
    private readonly observations: RtcServiceObservations;
    private static readonly PEER_ESTABLISHMENT_CALLBACK_ID = 'web-rtc-connection-service:peer-establishment';

    private readonly onRtcPeerLifecycleCallbacks: Map<string, WebRtcConnectionService.PeerLifecycleCallback> =
        new Map();

    private readonly peerEntryByPeerId = new Map<PeerId, PeerEntry>();
    private readonly heldInboundSignals: HeldInboundRtcSignals;
    private readonly peerEstablishmentWatchdog: AsyncCommand<PeerId, WebRtcConnectionService.Peer>;
    private readonly attemptBudget: RtcPeerConnectionAttemptBudget;
    private readonly failedOfferRelease: RtcFailedOfferRelease;
    /** Peers a caller disconnected, whose waiting lanes do not dial them again. */
    private readonly disconnectedPeers = new WeakSet<WebRtcConnectionService.Peer>();
    private nextConnectionGeneration: number;

    public readonly signaler: QRtcSignalingTransport;
    public readonly input: WebRtcConnectionService.InputDto;
    private readonly dependencies: WebRtcConnectionService.Dependencies;

    constructor(
        signaler: QRtcSignalingTransport,
        input: WebRtcConnectionService.InputDto,
        dependencies: WebRtcConnectionService.Dependencies
    ) {
        this.signaler = signaler;
        this.input = input;
        this.dependencies = dependencies;
        this.nextConnectionGeneration = dependencies.firstConnectionGeneration;
        this.peerEstablishmentWatchdog = new AsyncCommand<PeerId, WebRtcConnectionService.Peer>();
        this.attemptBudget = new RtcPeerConnectionAttemptBudget({
            nowEpochMs: this.dependencies.nowEpochMs,
            readPolicy: () => this.peerConnectionAttemptBudgetPolicy(),
            onExhausted: (event) =>
                this.notifyPeerLifecycle('onConnectExhausted', (callback) => callback.onConnectExhausted?.(event))
        });
        this.failedOfferRelease = new RtcFailedOfferRelease({
            timers: dependencies.timers,
            backoff: FAILED_OFFER_RELEASE_BACKOFF
        });
        this.observations = new RtcServiceObservations(input.sessionId, dependencies);
        this.admission = new RtcPeerAdmission({
            peers: this,
            entries: this.peerEntryByPeerId,
            maxPeerConnections: () => this.maxPeerConnections(),
            attemptBudget: this.attemptBudget,
            sessionId: input.sessionId,
            dependencies
        });
        this.heldInboundSignals = new HeldInboundRtcSignals({
            timers: dependencies.timers,
            readServerExpiryEpochMs: dependencies.readServerExpiryEpochMs,
            isAdmittedNow: (signal) => this.admission.isHeldSignalAdmittedNow(signal),
            receive: ({ signal, envelope }) => this.receiveSignal(signal, envelope)
        });
    }

    peerConnectionAttemptDiagnostics(
        peerId: PeerId
    ): WebRtcConnectionService.PeerConnectionAttemptDiagnostics | undefined {
        return this.attemptBudget.readPeer(peerId);
    }

    readPeerConnectionAttemptBudgetDiagnostics(): WebRtcConnectionService.PeerConnectionAttemptBudgetDiagnostics {
        return this.attemptBudget.readDiagnostics();
    }

    onRtcPeerLifecycleDo(id: string, callback: WebRtcConnectionService.PeerLifecycleCallback): WebRtcConnectionService {
        this.onRtcPeerLifecycleCallbacks.set(id, callback);
        return this;
    }

    removeRtcPeerLifecycleById(id: string): boolean {
        return this.onRtcPeerLifecycleCallbacks.delete(id);
    }

    removePeerIfPresent(
        peerId: string,
        options: WebRtcConnectionService.RemovePeerOptions = {}
    ): boolean {
        this.recordDisconnectedPeer(peerId);
        return this.removePeer(peerId, options, 'explicit-remove');
    }

    private removePeer(
        peerId: string,
        options: WebRtcConnectionService.RemovePeerOptions,
        issuer: RtcSignalingDiagnostics.TerminationIssuer
    ): boolean {
        this.observations.beginBatch();
        try {
            if (options.resetAttemptBudget !== false) {
                this.attemptBudget.clear(peerId, 'removal');
                this.failedOfferRelease.reset(peerId);
            }
            const entry = this.peerEntryByPeerId.get(peerId);
            if (entry === undefined || !this.releasePeer(entry, issuer)) {
                return false;
            }

            this.notifyPeerLifecycle('onDeleted', (callback) => callback.onDeleted(entry.peer));
            return true;
        }
        finally {
            this.observations.endNativeObservationBatch();
        }
    }

    private releasePeer(entry: PeerEntry, issuer: RtcSignalingDiagnostics.TerminationIssuer): boolean {
        const peer = entry.peer;
        const capture = this.observations.captureServiceTermination(entry, issuer);
        this.observations.deferPeerObservations(peer.connection);
        if (this.peerEntryByPeerId.get(peer.peerId) !== entry) {
            return false;
        }

        this.clearPeerEstablishmentTimeout(peer.peerId);
        this.failedOfferRelease.stopWaitingRelease(peer.peerId);
        this.attemptBudget.endAttempt(peer.peerId);
        this.peerEntryByPeerId.delete(peer.peerId);
        peer.media.reset();
        for (const channel of peer.channels.values()) {
            channel.removeRtcCallbackById(
                WebRtcConnectionService.PEER_ESTABLISHMENT_CALLBACK_ID
            );
            channel.reset();
        }
        peer.connection.reset();
        if (capture) {
            this.observations.enqueue(capture);
        }
        return true;
    }

    async connectSignaler(): Promise<WebRtcConnectionService> {
        await this.signaler.connect(
            {
                sessionId: this.input.sessionId,
                token: this.input.token,
                callbacks: this.toSignalingProtocol(),
                signalingDiagnostics: this.dependencies.signalingDiagnostics
            }
        );

        this.observations.initialized();
        return this;
    }

    peerIdsWithNoReconnectableLanes(): readonly string[] {
        return this.livePeers()
            .filter((peer) => !this.hasReconnectableDataChannels(peer))
            .map((peer) => peer.peerId);
    }

    knownPeerIds(): readonly string[] {
        return Array.from(this.peerEntryByPeerId.keys());
    }

    activePeerIds(): readonly string[] {
        return this.livePeers().map((peer) => peer.peerId);
    }

    readyPeerIdsForLane(
        laneId: string = DEFAULT_RTC_DATA_CHANNEL_LANE_ID
    ): readonly string[] {
        return this.livePeers()
            .filter((peer) => peer.channels.get(laneId)?.readHealth().readyState === 'open')
            .map((peer) => peer.peerId);
    }

    /** Peers whose setup has started and not yet established, on a native connection that is still alive. */
    inFlightPeerIds(): readonly string[] {
        return Array.from(this.peerEntryByPeerId.values())
            .filter((entry) =>
                entry.setup.phase === 'in-flight' &&
                this.isPeerConnectedOrInProgress(entry.peer)
            )
            .map((entry) => entry.peer.peerId);
    }

    readPeer(peerId: string): WebRtcConnectionService.Peer | undefined {
        return this.peerEntryByPeerId.get(peerId)?.peer;
    }

    readPeerChannel(
        peerId: string,
        laneId: string = DEFAULT_RTC_DATA_CHANNEL_LANE_ID
    ): QRtcDataChannel | undefined {
        return this.readPeer(peerId)?.channels.get(laneId);
    }

    readPeerHealth(peerId: string): RtcPeerHealth | undefined {
        const peer = this.readPeer(peerId);
        if (!peer) {
            return undefined;
        }

        return {
            peerId,
            channels: Array.from(peer.channels.entries())
                .map(([laneId, channel]) => ({
                    peerId,
                    laneId,
                    channel: channel.readHealth()
                }))
        };
    }

    readAllPeerHealth(): readonly RtcPeerHealth[] {
        return Array.from(this.peerEntryByPeerId.keys())
            .map((peerId) => this.readPeerHealth(peerId))
            .filter((health): health is RtcPeerHealth => health !== undefined);
    }

    disconnectPeer(peerId: string, options: WebRtcConnectionService.RemovePeerOptions = {}): boolean {
        this.recordDisconnectedPeer(peerId);
        return this.removePeer(peerId, options, 'disconnect-peer');
    }

    private recordDisconnectedPeer(peerId: string): void {
        const peer = this.readPeer(peerId);
        if (peer) {
            this.disconnectedPeers.add(peer);
        }
    }

    private toSignalingProtocol(): QRtcSignalingTransportCallbacks {
        return {
            onOpen: async () => {
                for (const { peer } of this.peerEntryByPeerId.values()) {
                    peer.connection.sendUnwrittenSignals();
                }
            },
            onClose: async () => {},
            onError: async () => {
                console.error('Signaling transport error');
            },
            onMessage: async (sessionId, _token, message) => {
                if (this.input.sessionId !== sessionId) {
                    this.admission.observeSignalRoute('wrong-session', undefined, undefined);
                    throw new Error('Message received for wrong session id');
                }
                const signal = decodeRtcSignalingEnvelope(message);
                if (signal.left) {
                    this.admission.observeSignalRoute('decode-rejected', undefined, undefined);
                    throw new TypeError(signal.left.message);
                }
                if (signal.right) {
                    if (this.dependencies.signalingDiagnostics) {
                        recordRtcSignalTransport(this.dependencies.signalingDiagnostics, signal.right, {
                            disposition: 'receipt',
                            localSessionId: sessionId,
                            id: message.id
                        });
                    }
                    // The peer's earlier signals go first when its admission has not released them yet.
                    this.releaseHeldInboundSignals();
                    await this.receiveSignal(signal.right, message);
                }
            }
        };
    }

    private async receiveSignal(message: QRtcSignalingMessage, envelope: ALMessage): Promise<void> {
        const peerId = message.fromId;
        if (message.toId !== this.input.sessionId) {
            this.admission.observeSignalRoute('wrong-target', message, undefined);
            return;
        }
        if (peerId === this.input.sessionId) {
            this.admission.observeSignalRoute('self', message, undefined);
            return;
        }
        const entry = this.reuseOrRemovePeer(peerId);
        if (entry) {
            const admission = this.admission.shouldKnownPeerReceive(message);
            if (!admission.allowed) {
                this.holdRetriedSignal(message, envelope, admission);
                return;
            }
            this.admission.observeSignalRoute('reuse-selected', message, undefined);
            try {
                await entry.peer.connection.receiveSignal(message);
                this.admission.observeSignalRoute('reuse-returned', message, undefined);
            }
            catch (caught) {
                this.admission.observeSignalRoute('reuse-threw', message, undefined);
                throw caught;
            }
            return;
        }
        const admission = this.admission.shouldCreatePeerFromInboundSignal(peerId, message);
        if (!admission.allowed) {
            this.holdRetriedSignal(message, envelope, admission);
            return;
        }
        const accepted = await this.acceptPeerIfAbsent(peerId, message);
        this.admission.observeSignalRoute(
            'accepted-peer-result',
            message,
            accepted.left?.kind ?? accepted.right?.outcome
        );
        if (accepted.left) {
            // The offering page waits a full window for an answer, so its offer is kept for the peer that starts when
            // the cooldown ends (D1321).
            if (accepted.left.kind === 'connect-exhausted' && this.admission.isAnsweringSide(peerId)) {
                this.holdSignal(message, envelope);
                return;
            }
            this.logPeerConnectionLeft(peerId, accepted.left);
        }
    }

    private holdRetriedSignal(
        signal: QRtcSignalingMessage,
        envelope: ALMessage,
        admission: InboundSignalAdmission
    ): void {
        if (admission.retryInboundSignal) {
            this.holdSignal(signal, envelope);
        }
    }

    private holdSignal(signal: QRtcSignalingMessage, envelope: ALMessage): void {
        if (this.heldInboundSignals.hold({ envelope, signal }) === 'over-limit') {
            this.admission.observeSignalRoute('held-limit', signal, undefined);
        }
    }

    /** Hands on the held signals of every peer that is admitted now, oldest first. */
    releaseHeldInboundSignals(): void {
        this.heldInboundSignals.releaseAdmitted();
    }

    /** The connect ends: what is held is memory only, and neither it nor a signal refused later may start a peer. */
    closeHeldInboundSignals(): void {
        this.heldInboundSignals.close();
    }

    async acceptPeerIfAbsent(
        peerId: string,
        message: QRtcSignalingMessage
    ): Promise<WebRtcConnectionService.PeerConnectionResult> {
        try {
            const signal = decodeRtcSignal(message);
            const connected = this.startPeerIfAbsent(peerId, !this.admission.isAnsweringSide(peerId));
            if (connected.left) {
                return connected;
            }
            const ensured = connected.right;
            if (!ensured) {
                return Either.ofLeft({
                    kind: 'connect-failed',
                    peerId,
                    error: new Error(`Peer ${peerId} missing after successful connection`),
                    startedSetup: false
                });
            }
            await ensured.peer.connection.receiveSignal(signal);
            return Either.ofRight(ensured);
        }
        catch (caught) {
            const error = toError(caught);
            return Either.ofLeft({
                kind: 'signal-handle-failed',
                peerId,
                error
            });
        }
    }

    ensurePeerConnectionStarted(
        peerId: string,
        isInitiator: boolean = !this.admission.isAnsweringSide(peerId)
    ): WebRtcConnectionService.PeerConnectionResult {
        const started = this.startPeerIfAbsent(peerId, isInitiator);
        if (started.right?.outcome === 'setup-started') {
            started.right.peer.connection.announce();
            // Another peer's signals wait: a pass that dials has counted its free places, and the new peer frees none.
            this.heldInboundSignals.releaseAdmittedOf(peerId);
        }
        return started;
    }

    private startPeerIfAbsent(peerId: string, isInitiator: boolean): WebRtcConnectionService.PeerConnectionResult {
        this.observations.beginBatch();
        try {
            if (peerId === this.input.sessionId) {
                return Either.ofLeft({
                    kind: 'self',
                    peerId
                });
            }

            let computed: ComputedPeerConnection;
            try {
                computed = this.createRtcPeerIfAbsent(peerId);
            }
            catch (caught) {
                return Either.ofLeft({ kind: 'connect-failed', peerId, error: toError(caught), startedSetup: false });
            }
            if (computed.decision === 'deny') {
                return Either.ofLeft({
                    kind: 'dial-denied',
                    peerId,
                    reason: computed.reason
                });
            }
            if (computed.decision === 'connect-exhausted') {
                return Either.ofLeft({
                    kind: 'connect-exhausted',
                    peerId,
                    event: computed.event,
                    error: new Error(RTC_CONNECT_ATTEMPT_BUDGET_EXHAUSTED_REASON)
                });
            }
            if (!computed.shouldConnect) {
                return Either.ofRight({ peer: computed.peer, outcome: computed.outcome });
            }
            this.observations.deferPeerObservations(computed.peer.connection);
            return this.startEnsuredPeerChannels(computed, isInitiator);
        }
        finally {
            this.observations.endNativeObservationBatch();
        }
    }

    private startEnsuredPeerChannels(
        computed: UsablePeerConnection,
        isInitiator: boolean
    ): WebRtcConnectionService.PeerConnectionResult {
        const peerId = computed.peer.peerId;
        try {
            this.startPeerChannels(computed.peer, isInitiator);
            return Either.ofRight({ peer: computed.peer, outcome: computed.outcome });
        }
        catch (caught) {
            const error = toError(caught);
            // A lane that failed to start on a live native connection leaves the setup
            // dialing: the next ensure retries the lane, and a lane wait reports it as
            // timed out or closed.
            if (this.isPeerConnectedOrInProgress(computed.peer)) {
                return Either.ofRight({ peer: computed.peer, outcome: computed.outcome });
            }
            const replacement = this.reuseOrRemovePeer(peerId);
            if (replacement) {
                return Either.ofRight({ peer: replacement.peer, outcome: resolveSetupOutcome(replacement.setup) });
            }
            return Either.ofLeft({
                kind: 'connect-failed',
                peerId,
                error,
                startedSetup: computed.outcome === 'setup-started'
            });
        }
    }

    private startPeerConnection(peer: WebRtcConnectionService.Peer): void {
        this.watchPeerEstablishmentIfEnabled(peer);
        peer.connection.connect({
            // The two pages' windows run in step, so an offer often arrives just before this one ends. It gets a full
            // window until the total duration of this page's own attempt budget has passed (D1321).
            onRemoteConnectionOffered: () => {
                if (
                    this.readPeer(peer.peerId) === peer &&
                    this.peerEstablishmentWatchdog.has(peer.peerId) &&
                    this.attemptBudget.hasTimeLeft(peer.peerId)
                ) {
                    this.watchPeerEstablishmentIfEnabled(peer);
                }
            },
            onConnected: async () => {
                if (this.peerEntryByPeerId.get(peer.peerId)?.setup.phase === 'established') {
                    this.notifyPeerLifecycle(
                        'onConnectedAfterEstablished',
                        (listener) => listener.onConnectedAfterEstablished?.(peer)
                    );
                    return;
                }
                this.markPeerEstablished(peer);
            },
            onClosed: async (_peerId, issuer) => {
                this.clearPeerEstablishmentTimeout(peer.peerId);
                // Churn must not refund the consumed establishment attempts.
                this.removePeer(peer.peerId, { resetAttemptBudget: false }, issuer);
            },
            onSignalingFailed: (failure) => {
                this.notifyPeerLifecycle(
                    'onSignalingFailed',
                    (listener) => listener.onSignalingFailed?.(peer, failure)
                );
                if (
                    failure.signalType === QRtcSignalingType.Offer && failure.admission.outcome === 'never-admitted'
                ) {
                    this.releaseSetupWithoutOffer(peer);
                }
            }
        });
    }

    /**
     * A setup whose offer never reached admission -- the browser refused it, or the send failed before the
     * transport gave a verdict -- has no offer outstanding and makes no other: `onnegotiationneeded` does not fire
     * again. An offer whose admission the transport rejected stays open, and its connection sends it again
     * (decisions RTC2 and RTC3). The setup is released, as its establishment timeout would
     * release it later, without refunding the attempt it spent, so the dialer starts the peer again on a fresh
     * native connection under the same attempt budget: the first such release at once, a later one after the
     * peer's backoff. An established peer keeps its connection.
     */
    private releaseSetupWithoutOffer(peer: WebRtcConnectionService.Peer): void {
        const entry = this.peerEntryByPeerId.get(peer.peerId);
        if (entry?.peer !== peer || entry.setup.phase !== 'in-flight') {
            return;
        }
        this.failedOfferRelease.startRelease(
            peer.peerId,
            () => this.removePeer(peer.peerId, { resetAttemptBudget: false }, 'local-offer-failed')
        );
    }

    private startPeerChannels(peer: WebRtcConnectionService.Peer, isInitiator: boolean): void {
        for (const channel of peer.channels.values()) {
            channel.connect(isInitiator);
        }
        peer.media.connect();
    }

    async ensurePeerLaneOpen(
        peerId: string,
        laneId: string = DEFAULT_RTC_DATA_CHANNEL_LANE_ID,
        options: WebRtcConnectionService.PeerLaneOpenOptions = {}
    ): Promise<WebRtcConnectionService.PeerLaneOpenResult> {
        const lane = { peerId, laneId };
        const timeoutMs = options.timeoutMs ?? DEFAULT_RTC_DATA_CHANNEL_OPEN_TIMEOUT_MS;
        let started:
            | WebRtcConnectionService.PeerConnectionResult
            | undefined;
        try {
            const result = await new PullPushCommand<WebRtcConnectionService.PeerConnectionResult, OpenPeerLane>(
                () => this.ensurePeerConnectionStarted(peerId, options.isInitiator),
                (connected, signal) =>
                    waitForRtcPeerLane({
                        ...lane,
                        connected,
                        timeoutMs,
                        signal,
                        continueAfter: (ended) => {
                            if (this.readPeer(peerId) === undefined && this.disconnectedPeers.has(ended)) {
                                return undefined;
                            }
                            const continued = this.ensurePeerConnectionStarted(peerId, options.isInitiator);
                            if (continued.right?.outcome === 'setup-started') {
                                started = continued;
                            }
                            return continued;
                        }
                    }),
                {
                    signal: options.signal,
                    timeoutMs,
                    hooks: {
                        onPullSuccess: (value) => {
                            started = value;
                        }
                    }
                }
            ).run();
            return { status: 'open', ...lane, ...result.pushed };
        }
        catch (caught) {
            const error = toError(caught);
            const result = toPeerLaneOpenResultFromError(error, lane, started?.right?.peer);
            if (
                options.cleanupOnFailure &&
                result.peer &&
                this.peerEntryByPeerId.get(result.peer.peerId)?.peer === result.peer
            ) {
                this.removePeer(result.peer.peerId, { resetAttemptBudget: false }, 'lane-wait-cleanup');
            }
            return result;
        }
    }

    private isPeerConnectedOrInProgress(existingPeer: WebRtcConnectionService.Peer): boolean {
        const peerConnection = existingPeer.connection.status.pc;
        if (peerConnection?.connectionState === 'connected') {
            // A remote close ends the channels and then the SCTP association at once, while the native
            // connection keeps reporting connected until its consent checks fail seconds later. Chromium
            // also reports the association closed for good when the handshake below it failed once and then
            // succeeded, as when the peer changed its native connection: its channels are open then (D1421).
            return peerConnection.sctp?.state !== 'closed' || this.hasOpenChannel(existingPeer);
        }
        return peerConnection?.connectionState === 'connecting' || peerConnection?.connectionState === 'new';
    }

    private hasOpenChannel(peer: WebRtcConnectionService.Peer): boolean {
        return Array.from(peer.channels.values()).some((channel) => channel.isOpen());
    }

    private hasReconnectableDataChannels(existingPeer: WebRtcConnectionService.Peer): boolean {
        return Array.from(existingPeer.channels.values())
            .some((channel) => channel.isReadyToConnect());
    }

    private createRtcPeerIfAbsent(peerId: string): ComputedPeerConnection {
        const existing = this.reuseOrRemovePeer(peerId);
        if (existing) {
            return {
                decision: 'use-peer',
                peer: existing.peer,
                shouldConnect: this.hasReconnectableDataChannels(existing.peer),
                outcome: resolveSetupOutcome(existing.setup)
            };
        }
        const admission = this.admission.shouldCreatePeerFromOutboundDial(peerId);
        if (!admission.allowed) {
            return {
                decision: 'deny',
                reason: admission.reason
            };
        }

        const exhaustedEvent = this.attemptBudget.consume(peerId);
        if (exhaustedEvent) {
            return { decision: 'connect-exhausted', event: exhaustedEvent };
        }

        return {
            decision: 'use-peer',
            peer: this.createPeer(peerId),
            shouldConnect: true,
            outcome: 'setup-started'
        };
    }

    private reuseOrRemovePeer(peerId: PeerId): PeerEntry | undefined {
        let entry = this.peerEntryByPeerId.get(peerId);
        while (entry && !this.isPeerConnectedOrInProgress(entry.peer)) {
            // A retained DTO does not authorize a replacement native connection.
            // Teardown precedes admission/capacity checks without refunding attempts.
            this.removePeer(peerId, { resetAttemptBudget: false }, 'unusable-peer-replacement');
            // A deletion observer may have created another admitted peer.
            entry = this.peerEntryByPeerId.get(peerId);
        }
        return entry;
    }

    private livePeers(): readonly WebRtcConnectionService.Peer[] {
        return Array.from(this.peerEntryByPeerId.values())
            .map((entry) => entry.peer)
            .filter((peer) => this.isPeerConnectedOrInProgress(peer));
    }

    private createPeer(peerId: PeerId): WebRtcConnectionService.Peer {
        const peer = this.createPeerHandle(peerId);
        const entry: PeerEntry = {
            peer,
            setup: Object.freeze({ phase: 'in-flight', peerId, startedAtEpochMs: this.dependencies.nowEpochMs() }),
            nativeAdmission: this.observations.getNativeScope()?.allocate('setup'),
            timeoutObserved: false,
            terminationObserved: false
        };
        this.peerEntryByPeerId.set(peerId, entry);
        this.observations.deferPeerObservations(peer.connection);
        const started = this.observations.captureServiceSetup(entry, 'setup-started');
        this.registerPeerEstablishmentCallbacks(peer);
        try {
            this.startPeerConnection(peer);
        }
        catch (caught) {
            // A peer whose native start threw was never observable: no creation or
            // deletion notice, while the consumed attempt still counts against the budget.
            this.releasePeer(entry, 'native-start-failure');
            throw caught;
        }

        this.notifyPeerLifecycle('onCreated', (callback) => callback.onCreated(peer));
        if (started) {
            this.observations.enqueue(started);
        }

        return peer;
    }

    private createPeerHandle(peerId: PeerId): WebRtcConnectionService.Peer {
        const connectionGeneration = this.nextConnectionGeneration;
        this.nextConnectionGeneration += 1;
        const connection = new QRtcPeerConnection(
            this.signaler,
            {
                sessionId: this.input.sessionId,
                token: this.input.token,
                peerSessionId: peerId,
                iceCandidates: this.input.iceCandidates,
                isPolite: this.admission.isAnsweringSide(peerId),
                connectionGeneration
            },
            this.dependencies
        );
        const channels = this.createDataChannels(connection, peerId);
        const reliableChannel = channels.get(DEFAULT_RTC_DATA_CHANNEL_LANE_ID);
        if (!reliableChannel) {
            throw new Error('No RTC data channel lanes configured');
        }

        return {
            peerId,
            connection,
            channel: reliableChannel,
            channels,
            media: new QRtcMediaChannel(connection, { peerId })
        };
    }

    private notifyPeerLifecycle(
        callbackName: keyof WebRtcConnectionService.PeerLifecycleCallback,
        invoke: (callback: WebRtcConnectionService.PeerLifecycleCallback) => void
    ): void {
        for (const callback of this.onRtcPeerLifecycleCallbacks.values()) {
            try {
                invoke(callback);
            }
            catch (caught) {
                console.error(`Error calling onRtcPeerLifecycleCallbacks.${callbackName}`, toError(caught));
            }
        }
    }

    private registerPeerEstablishmentCallbacks(peer: WebRtcConnectionService.Peer): void {
        for (const channel of peer.channels.values()) {
            channel.onRtcCallbacksDo(
                WebRtcConnectionService.PEER_ESTABLISHMENT_CALLBACK_ID,
                {
                    onOpen: async () => {
                        this.markPeerEstablished(peer);
                    }
                }
            );
        }
    }

    private watchPeerEstablishmentIfEnabled(peer: WebRtcConnectionService.Peer): void {
        const policy = this.peerEstablishmentTimeoutPolicy();
        if (
            !policy.enabled ||
            policy.timeoutMs <= 0 ||
            this.isPeerEstablished(peer)
        ) {
            return;
        }

        this.peerEstablishmentWatchdog.watch({
            key: peer.peerId,
            resource: peer,
            timeoutMs: policy.timeoutMs,
            isComplete: (watchedPeer) =>
                this.peerEntryByPeerId.get(watchedPeer.peerId)?.peer !== watchedPeer ||
                this.isPeerEstablished(watchedPeer),
            onTimeout: (watchedPeer, event) => this.expirePeerEstablishment(watchedPeer, event),
            onError: (error) => {
                console.error(
                    'Error handling RTC peer establishment timeout',
                    error
                );
            }
        });
    }

    private clearPeerEstablishmentTimeout(peerId: PeerId): void {
        this.peerEstablishmentWatchdog.complete(peerId);
    }

    private markPeerEstablished(peer: WebRtcConnectionService.Peer): void {
        const entry = this.peerEntryByPeerId.get(peer.peerId);
        if (!entry || entry.peer !== peer || entry.setup.phase === 'established') {
            return;
        }
        this.clearPeerEstablishmentTimeout(peer.peerId);
        this.attemptBudget.clear(peer.peerId, 'established');
        this.failedOfferRelease.reset(peer.peerId);

        const established: WebRtcConnectionService.PeerSetupEstablished = {
            ...entry.setup,
            phase: 'established',
            establishedAtEpochMs: this.dependencies.nowEpochMs()
        };
        entry.setup = established;
        const capture = this.observations.captureServiceSetup(entry, 'setup-established');
        if (this.peerEntryByPeerId.get(peer.peerId) !== entry) {
            return;
        }
        this.notifyPeerLifecycle('onEstablished', (callback) => callback.onEstablished?.(peer, established));
        if (capture) {
            this.observations.publishServiceObservation(capture);
        }
    }

    private expirePeerEstablishment(
        peer: WebRtcConnectionService.Peer,
        timeoutEvent: AsyncCommandTimeoutEvent<PeerId>
    ): void {
        const entry = this.peerEntryByPeerId.get(peer.peerId);
        if (!entry || entry.peer !== peer || entry.setup.phase !== 'in-flight') {
            return;
        }

        if (this.isPeerEstablished(peer)) {
            return;
        }

        const event: WebRtcConnectionService.PeerEstablishmentTimeoutEvent = {
            peerId: peer.peerId,
            timeoutMs: timeoutEvent.timeoutMs,
            startedAtEpochMs: entry.setup.startedAtEpochMs,
            timedOutAtEpochMs: this.dependencies.nowEpochMs(),
            reason: 'peer-establishment-timeout'
        };

        const capture = this.observations.captureServiceTimeout(entry, event, timeoutEvent);
        if (this.peerEntryByPeerId.get(peer.peerId) !== entry) {
            if (capture) {
                this.observations.publishServiceObservation({
                    ...capture,
                    service: { ...capture.service, removalDisposition: 'original-no-longer-current' }
                });
            }
            return;
        }
        console.warn(
            `RTC peer establishment timed out for ${peer.peerId} after ${event.timeoutMs}ms`
        );

        this.notifyPeerLifecycle('onConnectTimeout', (callback) => callback.onConnectTimeout?.(peer, event));

        const current = this.peerEntryByPeerId.get(peer.peerId)?.peer === peer;
        if (current) {
            this.removePeer(peer.peerId, { resetAttemptBudget: false }, 'establishment-timeout');
        }
        if (capture) {
            this.observations.publishServiceObservation({
                ...capture,
                service: {
                    ...capture.service,
                    removalDisposition: current ? 'original-removed' : 'original-no-longer-current'
                }
            });
        }
    }

    disposeNativeObservations(): void {
        this.observations.disposeNativeObservations(this.peerEntryByPeerId.values());
    }

    private peerEstablishmentTimeoutPolicy(): WebRtcConnectionService.PeerEstablishmentTimeoutPolicy {
        const policy = this.input.peerEstablishmentTimeout ??
            DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY;
        return {
            enabled: policy.enabled,
            timeoutMs: Math.max(0, Math.floor(policy.timeoutMs))
        };
    }

    private peerConnectionAttemptBudgetPolicy(): WebRtcConnectionService.PeerConnectionAttemptBudgetPolicy {
        const policy = this.input.peerConnectionAttemptBudget ??
            DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY;
        return {
            enabled: policy.enabled,
            maxAttempts: Math.max(1, Math.floor(policy.maxAttempts)),
            maxTotalDurationMs: Math.max(1, Math.floor(policy.maxTotalDurationMs)),
            cooldownMs: Math.max(0, Math.floor(policy.cooldownMs))
        };
    }

    private maxPeerConnections(): number {
        const requested = this.input.maxPeerConnections;
        if (
            requested === undefined ||
            !Number.isFinite(requested) ||
            requested <= 0
        ) {
            return DEFAULT_WEB_RTC_MAX_PEER_CONNECTIONS;
        }

        return Math.max(1, Math.floor(requested));
    }

    private isPeerEstablished(peer: WebRtcConnectionService.Peer): boolean {
        return peer.connection.status.pc?.connectionState === 'connected' || peer.connection.isOpen();
    }

    private createDataChannels(
        connection: QRtcPeerConnection,
        peerId: string
    ): Map<string, QRtcDataChannel> {
        const channels = new Map<string, QRtcDataChannel>();

        for (const lane of this.dataChannelLanes()) {
            channels.set(
                lane.id,
                new QRtcDataChannel(
                    connection,
                    {
                        peerId,
                        dataChannelName: lane.label,
                        faultPort: this.dependencies.faultPort,
                        clocks: {
                            readServerExpiryEpochMs: this.dependencies.readServerExpiryEpochMs,
                            readDeviceEpochMs: this.dependencies.nowEpochMs
                        },
                        dataChannelInit: lane.init,
                        binaryType: lane.binaryType,
                        flowControl: lane.flowControl
                    }
                )
            );
        }

        return channels;
    }

    private dataChannelLanes(): readonly RtcDataChannelLaneConfig[] {
        const explicit = this.input.dataChannelLanes ?? [];
        const hasReliable = explicit.some((lane) => lane.id === DEFAULT_RTC_DATA_CHANNEL_LANE_ID);

        if (hasReliable) {
            return explicit;
        }

        return [
            {
                id: DEFAULT_RTC_DATA_CHANNEL_LANE_ID,
                label: this.input.dataChannelName
            },
            ...explicit
        ];
    }

    private logPeerConnectionLeft(
        peerId: string,
        left: WebRtcConnectionService.PeerConnectionLeft
    ): void {
        if (left.kind === 'self') {
            console.warn(`Ignoring self-connection attempt for peer ${peerId}`);
            return;
        }

        if (left.kind === 'connect-exhausted') {
            console.warn(
                `RTC peer ${peerId} connection attempt budget exhausted until ${left.event.retryAfterEpochMs}`
            );
            return;
        }

        if (left.kind === 'dial-denied') {
            console.warn(
                `RTC peer creation denied for ${peerId}${left.reason ? `: ${left.reason}` : ''}`
            );
            return;
        }

        console.error(`Failed to connect peer ${peerId}: ${left.kind}`, left.error);
    }
}

/** Whether the ensure started a setup: it created the peer, even when the same call already ended it. */
export function isPeerSetupStarted(result: WebRtcConnectionService.PeerConnectionResult): boolean {
    return result.right?.outcome === 'setup-started' ||
        (result.left?.kind === 'connect-failed' && result.left.startedSetup);
}

function resolveSetupOutcome(
    setup: WebRtcConnectionService.PeerSetup
): WebRtcConnectionService.PeerConnectionEnsureOutcome {
    return setup.phase === 'in-flight' ? 'setup-in-flight' : 'setup-established';
}
