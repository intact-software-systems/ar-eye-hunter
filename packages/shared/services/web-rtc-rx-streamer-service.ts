import { Temporal } from '@js-temporal/polyfill';

import type { ALMessage } from '../al-contracts/al-contract.ts';
import {
    decodeALMessageValue,
    decodePersistedALMessage,
    type ALMessageRejection
} from '../al-contracts/al-message-persistence-validation.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    toALMessageEnvelopeBytes
} from '../al-contracts/al-message-resource-limits.ts';
import type { ALMessageHandlingPlan } from '../al-contracts/al-policy.ts';
import {
    isALEdgeConfirmation,
    isALEdgeDeliveryFrame
} from '../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { isPageMadeALMessageId } from '../al-contracts/message-id/al-message-id.ts';
import { isALControlIdentityConflict } from '../alm/delivery/al-control-identity-conflict.ts';
import {
    decodeEdgeConfirmationBundle,
    isEdgeConfirmationBundle
} from '../alm/edge-delivery/edge-confirmation-bundle.ts';
import { toEdgeCopyRepeat } from '../alm/edge-delivery/edge-delivery-frames.ts';
import type { EdgeDelivery } from '../alm/edge-delivery/edge-delivery.ts';
import {
    ALInboundMessageRuntime,
    type ALInboundRuntimeStores,
    type ALVolatileInboundRuntimeStores
} from '../alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '../alm/inbound/al-inbound-resync-required.ts';
import {
    ALInboundRtcAckObservation,
    type ALInboundRuntimeDiagnosticsSink
} from '../alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toALRtcPeerSource } from '../alm/inbound/al-inbound-source-validation.ts';
import { createDefaultALInboundRuntimeResources } from '../alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { resolveALInboundStoreDurability } from '../alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import {
    isALExpiredCopy,
    toALUnreceiptedLiveStream
} from '../alm/inbound/none-kept/to-al-unreceipted-live-stream.ts';
import type { ALInboundOrderingSkip } from '../alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import {
    AL_SESSION_NO_APP_HAND_OVERS,
    type ALSessionAppHandOvers
} from '../alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import type { ALOutboundCancelOutcome, ALOutboundEnqueueResult } from '../alm/outbound/al-outbound-message-runtime.ts';
import type { ALDurableWorkOwnership } from '../alm/work/al-durable-work-ownership.ts';
import {
    EnqueuedType,
    type OverlayInfo,
    type PeerId,
    type RttMeasurementInfo
} from '../api/api-config.ts';
import type { GroupSnapshot } from '../api/group-types.ts';
import type { RtcCarrierGapAdmission } from '../multicast/compute-rtc-outbound-carrier-availability.ts';
import { RtcReceiptProofSigner } from '../multicast/receipt-proof/rtc-receipt-proof-signer.ts';
import { isRtcRouteNeed } from '../multicast/route-need/rtc-route-need.ts';
import type { WebRtcOverlayMulticastManager } from '../multicast/web-rtc-overlay-multicast-manager.ts';
import { NonRetryableException } from '../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { ResourceEntry } from '../queuebox/ResourceEntry.ts';
import type { Either } from '../resilience/Either.ts';
import { toError } from '../resilience/to-error.ts';
import type { PublicationCrypto } from '../signature/publication-crypto.ts';
import type { QRtcClientCallbacks } from '../webrtc/qrtc-client-callbacks.ts';
import type { QRtcMediaPolicy } from '../webrtc/qrtc-peer-connection.ts';
import type { InboxOutboxEngine } from './inbox-outbox-engine.ts';
import { QueueBoxUtilities } from './queue-box-utilities.ts';
import type { OnMessageCallback } from './queue-message-callbacks.ts';
import { RTC_NEIGHBOUR_TURN_LIMITS, RtcNeighbourTurns } from './rtc-neighbour-turns.ts';
import type { WebRtcConnectionService } from './web-rtc-connection-service.ts';
import {
    defaultMaxMissedPings,
    defaultPingFrequencyMsecs,
    isHeartbeatMessage,
    WebRtcHeartbeatService,
    type PingResult
} from './web-rtc-heartbeat-service.ts';

export interface RttMeasurementCallbacks {
    readonly onHeartbeat: (rtt: RttMeasurementInfo) => Promise<void>;
}

export namespace WebRtcRxStreamerService {
    export interface Status {
        localMediaStream: MediaStream | undefined;
        localAudioEnabled: boolean;
        localVideoEnabled: boolean;
        mediaPolicy: QRtcMediaPolicy | undefined;
    }

    /** What the page holds of a room, each as the very object its cache keeps. */
    export interface RoomAuthority {
        readonly snapshot: GroupSnapshot | undefined;
        readonly acceptedLayout: OverlayInfo | undefined;
    }

    /** A copy, what one admission answered, and its room's authority read before that admission began. */
    export interface JudgedRoomCopy {
        readonly message: ALMessage;
        /** `undefined`: the admission rejected the copy, as it also does when the room changed while it ran. */
        readonly acceptance: ALInboundMessageRuntime.Acceptance | undefined;
        readonly fromPeerId: PeerId;
        readonly authorityBefore: RoomAuthority;
    }

    export interface RoomAuthorityRefresh {
        readRoomAuthority(message: ALMessage): RoomAuthority;
        /**
         * The turn of a copy that arrives while earlier copies of its room are being admitted again: true admits it, false
         * gives it up. `undefined` when it need not wait for any.
         */
        beforeInboundAdmission(message: ALMessage, fromPeerId: PeerId): Promise<boolean> | undefined;
        /**
         * Resolves true once the copy's room has changed since `authorityBefore` or was read for it, which admits the
         * copy again through the full check; false when the answer is final or the copy is given up.
         */
        afterInboundAdmission(copy: JudgedRoomCopy): Promise<boolean>;
        /** Gives up the peer's copies that wait to be shown; one shown already, or whose turn is to come, is admitted again. */
        removePeer(peerId: PeerId): void;
        dispose(): void;
    }

    export interface Input {
        readonly creationNow?: QueueBoxUtilities.CreationClock;
        readonly queueEngine?: InboxOutboxEngine;
        readonly multicast: WebRtcOverlayMulticastManager;
        /** The page key this session signs the receipts a `receiver` or `leader` send counts it for with. */
        readonly publicationCrypto: PublicationCrypto;
        readonly sessionId: string;
        readonly inboundStores?: ALInboundRuntimeStores;
        readonly inboundVolatileStores?: ALVolatileInboundRuntimeStores;
        readonly nowEpochMs?: () => number;
        /** Conservative creation time for RTT facts; expiry continues to use nowEpochMs. */
        readonly rttCreationNowEpochMs?: () => number;
        readonly workNowEpochMs?: () => number;
        readonly heartbeat?: Pick<WebRtcHeartbeatService.InputDto, 'maxMissedPings' | 'pingFrequencyMsecs'>;
        readonly roomAuthorityRefresh?: RoomAuthorityRefresh;
        readonly inboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
        /**
         * Hears what this receiver's ingress decided about each data message, about a live value that counts as lost only
         * once its origin's signature holds; absent, nothing follows it.
         */
        readonly onDataAdmission?: ALInboundMessageRuntime.Dependencies['onDataAdmission'];
        /** Absent, no recovery owner is told of a track this receiver can no longer order. */
        readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
        /** Hears each range of a conversation this receiver skips. */
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        /** Absent, this receiver's app was handed nothing, as far as its lanes can tell. */
        readonly appHandOvers?: ALSessionAppHandOvers;
        /** The browser's per-connect session claim; absent, this receiver's inbound runtime owns its durable work. */
        readonly durableWorkOwnership?: ALDurableWorkOwnership;
        /** Absent, the page neither sends nor reads the frames of edge delivery. */
        readonly edgeDelivery?: EdgeDelivery;
    }

    export interface Dependencies {
        readonly multicast: WebRtcOverlayMulticastManager;
        /** Reaches the inbound runtime's receipt signer alone: the streamer keeps neither the key nor the signer. */
        readonly publicationCrypto: PublicationCrypto;
        readonly sessionId: string;
        readonly inboundRuntime: ALInboundMessageRuntime.Resources;
        readonly epochNow: () => number;
        readonly rttCreationNowEpochMs: () => number;
        readonly heartbeat: {
            readonly maxMissedPings: number;
            readonly pingFrequencyMsecs: number;
        };
        readonly roomAuthorityRefresh: RoomAuthorityRefresh | undefined;
        readonly inboundDiagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly onDataAdmission: ALInboundMessageRuntime.Dependencies['onDataAdmission'];
        readonly onResyncRequired: ((resync: ALInboundResyncRequired) => void) | undefined;
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        readonly appHandOvers: ALSessionAppHandOvers;
        readonly edgeDelivery: EdgeDelivery | undefined;
    }
}

const UNKNOWN_MESSAGE_ID_FORM: ALMessageRejection = {
    code: 'malformed',
    message: 'The message id is not of the form pages make'
};

const WAITING_BOUND_REACHED: ALMessageRejection = {
    code: 'capacity',
    message: 'The bound of the copies that wait for their turn is reached'
};

interface ObservedRtcAdmission {
    readonly message: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly observation: ALInboundRtcAckObservation | undefined;
    readonly pass: ALInboundRtcAckObservation.AdmissionInput['pass'];
}

export class WebRtcRxStreamerService {
    private static readonly ALL_IN = '*';

    private readonly onInboxMessageCallbacks = new Map<string, OnMessageCallback>();
    private readonly onRttMeasurementCallbacks = new Map<string, RttMeasurementCallbacks>();

    private readonly onRemoteStreamCallbacks: Map<
        string,
        (peerId: string, stream: MediaStream, event: RTCTrackEvent) => Promise<void>
    > = new Map();

    private readonly status: WebRtcRxStreamerService.Status = {
        localMediaStream: undefined,
        localAudioEnabled: false,
        localVideoEnabled: false,
        mediaPolicy: undefined
    };

    private readonly heartbeatByPeerId = new Map<PeerId, WebRtcHeartbeatService>();
    private readonly peersByPeerId = new Map<PeerId, WebRtcConnectionService.Peer>();
    /** An ES private field: app code reaches the streamer, never the receipt signer its inbound runtime holds. */
    readonly #inboundRuntime: ALInboundMessageRuntime;
    readonly #turns: Readonly<Record<'control' | 'durable' | 'volatile', RtcNeighbourTurns>> = {
        control: new RtcNeighbourTurns(RTC_NEIGHBOUR_TURN_LIMITS),
        durable: new RtcNeighbourTurns(RTC_NEIGHBOUR_TURN_LIMITS),
        volatile: new RtcNeighbourTurns(RTC_NEIGHBOUR_TURN_LIMITS)
    };
    private disposed = false;
    private rttReportingPeerIds: ReadonlySet<PeerId> | undefined;
    /**
     * One counter for every peer's measurements, so each pair's versions only rise across a heartbeat restart
     * or a peer's replacement and nothing is kept per peer (D181).
     */
    private lastRttVersion = 0;

    public readonly multicast: WebRtcOverlayMulticastManager;
    public readonly sessionId: string;
    private readonly dependencies: Omit<WebRtcRxStreamerService.Dependencies, 'publicationCrypto'>;

    constructor(dependencies: WebRtcRxStreamerService.Dependencies) {
        const { publicationCrypto, ...retained } = dependencies;
        this.dependencies = retained;
        this.multicast = dependencies.multicast;
        this.sessionId = dependencies.sessionId;
        this.#inboundRuntime = new ALInboundMessageRuntime(
            {
                ...dependencies.inboundRuntime,
                carrier: 'rtc',
                orderingObserver: 'addressed',
                planIncomingMessage: (msg, source, observations) => {
                    return this.multicast.planIncomingMessage(msg, source, observations);
                },
                verifyPublicationProof: async (msg) => await this.multicast.verifyPublicationProof(msg),
                receiptProofs: { kind: 'signed', signer: new RtcReceiptProofSigner({ crypto: publicationCrypto }) },
                canDispatchMessage: (message) => this.canDispatchFrame(message),
                dispatchInboxEntry: async (entry, plan) => {
                    return await this.dispatchInboxEntry(entry, plan);
                },
                sendControlMessages: async (msgs) => {
                    await this.multicast.handoffControlMessages(msgs);
                },
                onControlMessage: async (msg) => {
                    const admitted = await this.multicast.acceptControlMessage(msg);
                    return admitted.kind === 'storage-unavailable' || isALControlIdentityConflict(admitted)
                        ? admitted
                        : undefined;
                },
                forwardMessage: async ({ msg, fromPeerId }) => {
                    await this.multicast.forwardIfRequired(msg, fromPeerId);
                },
                forwardRetriedCopy: async (copy) => {
                    await this.multicast.forwardRetriedCopy(copy);
                },
                readHeldRouteServedPeerIds: (msg) => this.multicast.readHeldRouteServedPeerIds(msg),
                ...this.multicast.toInboundRoutes(),
                isRoomPeerPresent: (msg, peerId) => this.multicast.isRoomPeerPresent(msg, peerId),
                onDataAdmission: (msg, admission) => void this.tellDataAdmission(msg, admission),
                onResyncRequired: dependencies.onResyncRequired,
                onOrderingSkip: dependencies.onOrderingSkip,
                appHandOvers: dependencies.appHandOvers,
                diagnostics: dependencies.inboundDiagnostics
            }
        );
    }

    addPeer(peer: WebRtcConnectionService.Peer): void {
        if (this.peersByPeerId.has(peer.peerId)) {
            console.warn(`Peer ${peer.peerId} already exists. Ignoring ...`);
            return;
        }

        this.peersByPeerId.set(peer.peerId, peer);
        this.registerPeerMessages(peer);
        this.registerPeerMedia(peer);
    }

    private registerPeerMessages(peer: WebRtcConnectionService.Peer): void {
        peer.channel
            .onRtcCallbacksDo(
                this.toHeartbeatCallbackId(peer.peerId),
                this.toHeartbeatCallbacks(peer.peerId)
            )
            .onRtcMessageDo(
                this.toRtcChannelSubscriptionId(peer.peerId),
                {
                    maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes,
                    onMessage: async (value) => await this.admitPeerMessage(peer, value)
                }
            );
    }

    private async admitPeerMessage(peer: WebRtcConnectionService.Peer, value: unknown): Promise<void> {
        if (!this.isCurrentPeer(peer) || isHeartbeatMessage(value) || isRtcRouteNeed(value)) {
            return;
        }
        const decoded = isEdgeConfirmationBundle(value)
            ? decodeEdgeConfirmationBundle(value)
            : decodeALMessageValue(value).mapRight((message) => [message]);
        if (decoded.left) {
            this.recordUndecodedRejection(peer.peerId, decoded.left);
            return;
        }
        await Promise.all(decoded.right!.map((message) => this.admitPeerMessageInTurn(peer, message)));
    }

    private async admitPeerMessageInTurn(peer: WebRtcConnectionService.Peer, message: ALMessage): Promise<void> {
        // Judged before the message can wait for its room. A control of an unknown version is refused by the admission.
        if (!message.payload.typeId.startsWith('al.control.') && !isPageMadeALMessageId(message.id.msgId)) {
            this.recordUndecodedRejection(peer.peerId, UNKNOWN_MESSAGE_ID_FORM);
            return;
        }
        const turns = this.selectTurns(message);
        const turn = turns.begin({
            fromPeerId: peer.peerId,
            originPeerId: message.id.senderId,
            isOrdered: message.ordering !== undefined,
            computeByteLength: () => toALMessageEnvelopeBytes(message),
            readRepeat: () => toEdgeCopyRepeat(message)
        });
        if (turn === false) {
            return;
        }
        if (turn !== true && !await turn) {
            if (!this.disposed) {
                this.recordUndecodedRejection(peer.peerId, WAITING_BOUND_REACHED);
            }
            return;
        }
        let endTurn: (() => void) | undefined = () => void turns.end();
        const endTurnOnce = () => {
            endTurn?.();
            endTurn = undefined;
        };
        try {
            await this.admitDecodedPeerMessage(peer, message, endTurnOnce);
        }
        finally {
            endTurnOnce();
        }
    }

    /**
     * Each kind has turns of its own: browser storage answers later than memory, and a confirmation that waited behind the
     * data would come when its sender has sent the same again.
     */
    private selectTurns(message: ALMessage): RtcNeighbourTurns {
        if (message.payload.typeId.startsWith('al.control.') || isALEdgeConfirmation(message)) {
            return this.#turns.control;
        }
        return resolveALInboundStoreDurability(message) === 'durable' ? this.#turns.durable : this.#turns.volatile;
    }

    /** Ends its turn after the first judgement, or before one that waits for the room. */
    private async admitDecodedPeerMessage(
        peer: WebRtcConnectionService.Peer,
        message: ALMessage,
        endTurn: () => void
    ): Promise<void> {
        const source = toALRtcPeerSource(peer.peerId, message);
        const observation = ALInboundRtcAckObservation.tryCreate(this.dependencies, message, peer.peerId);
        observation?.callbackEntered();
        const refresh = this.dependencies.roomAuthorityRefresh;
        const roomTurn = refresh?.beforeInboundAdmission(message, peer.peerId);
        if (roomTurn) {
            endTurn();
            if (!await roomTurn) {
                return;
            }
        }
        let pass: ObservedRtcAdmission['pass'] = 'initial';
        // A copy that waited is judged also when its connection has ended since, and then waits no more.
        while (!this.disposed) {
            const authorityBefore = refresh?.readRoomAuthority(message);
            const arrivalContext = this.multicast.readArrivalContext(message);
            const { right: acceptance } = await this.admitObservedRtcMessage({ message, source, observation, pass });
            endTurn();
            if (acceptance?.kind === 'admitted') {
                this.multicast.acceptAdmission(message, arrivalContext);
                if (!acceptance.forwardsOnly) {
                    this.dependencies.edgeDelivery?.acceptFrame(message);
                }
            }
            if (
                !refresh || !authorityBefore || !this.isCurrentPeer(peer) ||
                !await refresh.afterInboundAdmission({
                    message,
                    acceptance,
                    fromPeerId: peer.peerId,
                    authorityBefore
                })
            ) {
                return;
            }
            pass = 'after-authority-refresh';
        }
    }

    private isCurrentPeer(peer: WebRtcConnectionService.Peer): boolean {
        return !this.disposed && this.peersByPeerId.get(peer.peerId) === peer;
    }

    private async admitObservedRtcMessage(
        admission: ObservedRtcAdmission
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        let admitted: Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>;
        try {
            admitted = await this.#inboundRuntime.admitIncomingMessage(admission.message, admission.source);
        }
        catch (caught) {
            admission.observation?.admissionResult({ pass: admission.pass, admitted: 'threw' });
            throw caught;
        }
        admission.observation?.admissionResult({ pass: admission.pass, admitted });
        return admitted;
    }

    /**
     * No plan judges the proof of a copy past its deadline, so one that counts as lost is told of only once its origin's
     * signature holds. No other copy costs a check.
     */
    private async tellDataAdmission(message: ALMessage, admission: ALInboundMessageRuntime.Admission): Promise<void> {
        const isLost = isALExpiredCopy(admission) &&
            toALUnreceiptedLiveStream(message, this.sessionId) !== undefined;
        if (!isLost || await this.multicast.isSignedByItsOrigin(message)) {
            this.dependencies.onDataAdmission?.(message, admission);
        }
    }

    private recordUndecodedRejection(peerId: PeerId, rejection: ALMessageRejection): void {
        try {
            this.dependencies.inboundDiagnostics?.({
                kind: 'undecoded-rejection',
                carrier: 'rtc',
                fromPeerId: peerId,
                rejection: rejection.code
            });
        }
        catch { /* Optional diagnostics cannot change mandatory work. */ }
    }

    private registerPeerMedia(peer: WebRtcConnectionService.Peer): void {
        if (this.status.mediaPolicy) {
            peer.connection.applyMediaPolicy(this.status.mediaPolicy);
        }

        peer.media
            .onRemoteStreamDo(
                this.toRtcMediaSubscriptionId(peer.peerId),
                (stream, event) => this.publishRemoteStream(peer.peerId, stream, event)
            );

        if (this.status.localMediaStream) {
            peer.media.setParameters(
                this.status.localMediaStream,
                this.status.localAudioEnabled,
                this.status.localVideoEnabled
            )
                .catch((error) => console.error('Error setting local media parameters', toError(error)));
        }
    }

    private async publishRemoteStream(peerId: PeerId, stream: MediaStream, event: RTCTrackEvent): Promise<void> {
        for (const callback of this.onRemoteStreamCallbacks.values()) {
            try {
                await callback(peerId, stream, event);
            }
            catch (error) {
                console.error('Error calling onRemoteStream callback', toError(error));
            }
        }
    }

    removePeer(peer: WebRtcConnectionService.Peer): void {
        this.peersByPeerId.delete(peer.peerId);
        this.dependencies.roomAuthorityRefresh?.removePeer(peer.peerId);

        peer.media.removeOnRemoteStreamCallbackById(this.toRtcMediaSubscriptionId(peer.peerId));
        peer.channel.removeOnRtcMessageCallbackById(this.toRtcChannelSubscriptionId(peer.peerId));
        peer.channel.removeRtcCallbackById(this.toHeartbeatCallbackId(peer.peerId));

        const heartbeat = this.heartbeatByPeerId.get(peer.peerId);

        heartbeat?.stop();

        this.heartbeatByPeerId.delete(peer.peerId);
    }

    stopAllHeartbeats(): void {
        let failure: Error | undefined;
        for (const heartbeat of this.heartbeatByPeerId.values()) {
            try {
                heartbeat.stop();
            }
            catch (caught) {
                failure ??= toError(caught);
            }
        }
        this.heartbeatByPeerId.clear();
        if (failure) {
            throw failure;
        }
    }

    /**
     * For a page whose connection ends or that leaves its room: the senders hear now what it has of their messages.
     * Undefined when there is nothing to say, else settles once all of it was handed to its channels or given up.
     */
    flushConfirmations(): Promise<void> | undefined {
        return this.dependencies.edgeDelivery?.flushConfirmations();
    }

    async dispose(): Promise<void> {
        this.disposed = true;
        this.dependencies.edgeDelivery?.dispose();
        Object.values(this.#turns).forEach((turns) => turns.dispose());
        let failure: Error | undefined;
        try {
            this.dependencies.roomAuthorityRefresh?.dispose();
        }
        catch (caught) {
            failure = toError(caught);
        }
        const disposingInbound = this.#inboundRuntime.dispose();
        try {
            this.stopAllHeartbeats();
        }
        catch (caught) {
            failure ??= toError(caught);
        }
        try {
            await disposingInbound;
        }
        catch (caught) {
            failure ??= toError(caught);
        }
        if (failure) {
            throw failure;
        }
    }

    setRttReportingPeerIds(peerIds: readonly PeerId[]): void {
        this.rttReportingPeerIds = new Set(peerIds);
        for (const [peerId, heartbeat] of this.heartbeatByPeerId.entries()) {
            if (!this.shouldReportRttForPeer(peerId)) {
                heartbeat.stopReporting();
            }
        }

        for (const peerId of peerIds) {
            const peer = this.peersByPeerId.get(peerId);
            // A lane still connecting may have opened before and tell nobody when it is open again (D1304).
            if (peer && !peer.channel.isReadyToConnect()) {
                this.startRtcHeartbeats(peerId).catch((error) =>
                    console.error(`Failed to start RTT heartbeat for ${peerId}`, toError(error))
                );
            }
        }
    }

    private toHeartbeatCallbacks(peerId: string): QRtcClientCallbacks {
        return {
            onClose: () => {
                const heartbeat = this.heartbeatByPeerId.get(peerId);
                if (heartbeat) {
                    heartbeat.stop();
                }

                this.heartbeatByPeerId.delete(peerId);

                return Promise.resolve();
            },
            onOpen: () => {
                return this.startRtcHeartbeats(peerId);
            }
        };
    }

    private startRtcHeartbeats(peerId: string): Promise<void> {
        const peer = this.peersByPeerId.get(peerId);
        if (!peer) {
            return Promise.resolve();
        }

        let heartbeat = this.heartbeatByPeerId.get(peerId);
        if (!heartbeat) {
            heartbeat = new WebRtcHeartbeatService({
                sessionId: this.sessionId,
                peerSessionId: peerId,
                channel: peer.channel,
                maxMissedPings: this.dependencies.heartbeat.maxMissedPings,
                pingFrequencyMsecs: this.dependencies.heartbeat.pingFrequencyMsecs
            });
            this.heartbeatByPeerId.set(peerId, heartbeat);
        }
        heartbeat.startResponding();
        if (this.shouldReportRttForPeer(peerId)) {
            heartbeat.start(this.toRttMeasurementCallbacks(peerId));
        }
        return Promise.resolve();
    }

    private toRttMeasurementCallbacks(peerId: string): WebRtcHeartbeatService.Callbacks {
        return {
            onMissedHeartbeat: (peerId: string) => {
                console.log(`Missed heartbeat from ${peerId}.`);
                return Promise.resolve();
            },
            onHeartbeat: (result) => {
                this.publishRttMeasurement(peerId, result);
                return Promise.resolve();
            }
        };
    }

    private publishRttMeasurement(peerId: PeerId, result: PingResult): void {
        const version = Math.max(this.lastRttVersion + 1, result.version);
        this.lastRttVersion = version;
        const rtt: RttMeasurementInfo = {
            sessionIdFrom: this.sessionId,
            sessionIdTo: peerId,
            rttMs: result.rttMsecs,
            createdAtEpochMs: this.dependencies.rttCreationNowEpochMs(),
            version
        };
        for (const callback of this.onRttMeasurementCallbacks.values()) {
            callback.onHeartbeat(rtt).catch((error) =>
                console.error('Error calling onRttMeasurementCallback', toError(error))
            );
        }
    }

    private shouldReportRttForPeer(peerId: PeerId): boolean {
        return this.rttReportingPeerIds === undefined ||
            this.rttReportingPeerIds.has(peerId);
    }

    private toRtcMediaSubscriptionId(peerId: PeerId) {
        return this.sessionId + '-' + peerId + '-rtc-media-remote-stream';
    }

    private toRtcChannelSubscriptionId(peerId: PeerId) {
        return this.sessionId + '-' + peerId + '-rtc-inbox';
    }

    private toHeartbeatCallbackId(peerId: PeerId) {
        return this.sessionId + '-' + peerId + '-rtc-datachannel-lifecycle';
    }

    /** A copy of edge delivery waits for a listener of the message in it; a frame with no message in it waits for nobody. */
    private canDispatchFrame(frame: ALMessage): boolean {
        if (this.dependencies.edgeDelivery === undefined || !isALEdgeDeliveryFrame(frame)) {
            return this.hasInboxConsumer(frame.payload.typeId);
        }
        const typeId = this.dependencies.edgeDelivery.readCopiedTypeId(frame);
        return typeId === undefined || this.hasInboxConsumer(typeId);
    }

    private hasInboxConsumer(typeId: string): boolean {
        return this.onInboxMessageCallbacks.has(typeId) ||
            this.onInboxMessageCallbacks.has(WebRtcRxStreamerService.ALL_IN);
    }

    private async dispatchInboxEntry(
        entry: ResourceEntry,
        plan: ALMessageHandlingPlan
    ): Promise<void | 'retry'> {
        const frame = decodePersistedALMessage(entry.resource);
        const { edgeDelivery } = this.dependencies;
        if (edgeDelivery === undefined || !isALEdgeDeliveryFrame(frame)) {
            return await this.dispatchMessage(frame, entry, plan);
        }
        const message = edgeDelivery.readCopiedMessage(frame);
        return message && await this.dispatchMessage(message, entry, plan);
    }

    private async dispatchMessage(
        message: ALMessage,
        entry: ResourceEntry,
        plan: ALMessageHandlingPlan
    ): Promise<void | 'retry'> {
        if (entry.audit.expiryTs.epochMilliseconds <= this.dependencies.epochNow()) {
            throw new NonRetryableException('Inbound message expired before consumer delivery');
        }
        const selected = this.onInboxMessageCallbacks.get(message.payload.typeId) ??
            (plan.ownership.exclusive ? this.onInboxMessageCallbacks.get(WebRtcRxStreamerService.ALL_IN) : undefined);
        await selected?.onMessage(message, entry);
        if (this.disposed) {
            return 'retry';
        }
        const wildcard = plan.ownership.exclusive
            ? undefined
            : this.onInboxMessageCallbacks.get(WebRtcRxStreamerService.ALL_IN);
        if (wildcard !== undefined) {
            if (entry.audit.expiryTs.epochMilliseconds <= this.dependencies.epochNow()) {
                throw new NonRetryableException('Inbound message expired before wildcard delivery');
            }
            await wildcard.onMessage(message, entry);
        }

        if (selected === undefined && wildcard === undefined) {
            return 'retry';
        }
    }

    onAllInboxMessagesDo(callback: OnMessageCallback, forceUpdate: boolean = false): WebRtcRxStreamerService {
        if (!forceUpdate && this.onInboxMessageCallbacks.has(WebRtcRxStreamerService.ALL_IN)) {
            throw new Error('Cannot set multiple Rtc inbox callbacks for ALL_IN');
        }

        this.onInboxMessageCallbacks.set(WebRtcRxStreamerService.ALL_IN, callback);
        this.dependencies.inboundRuntime.queueEngine.wake();
        return this;
    }

    onInboxMessageDo(id: string, callback: OnMessageCallback): WebRtcRxStreamerService {
        this.onInboxMessageCallbacks.set(id, callback);
        this.dependencies.inboundRuntime.queueEngine.wake();
        return this;
    }

    removeInboxMessageCallback(id: string): boolean {
        return this.onInboxMessageCallbacks.delete(id);
    }

    onRemoteStreamDo(
        id: string,
        callback: (peerId: string, stream: MediaStream, event: RTCTrackEvent) => Promise<void>
    ): WebRtcRxStreamerService {
        this.onRemoteStreamCallbacks.set(id, callback);
        return this;
    }

    removeOnRemoteStreamCallbackById(id: string): boolean {
        return this.onRemoteStreamCallbacks.delete(id);
    }

    onRttMeasurementDo(id: string, callback: RttMeasurementCallbacks) {
        this.onRttMeasurementCallbacks.set(id, callback);
    }

    removeRttMeasurementCallback(id: string): boolean {
        return this.onRttMeasurementCallbacks.delete(id);
    }

    cancelOutbox(msgId: string, traceId: string): ALOutboundCancelOutcome {
        this.dependencies.edgeDelivery?.closeSend(msgId);
        return this.multicast.cancel(msgId, traceId);
    }

    async handOverOutbox(msgId: string): Promise<void> {
        this.dependencies.edgeDelivery?.closeSend(msgId);
        await this.multicast.handOver(msgId);
    }

    /**
     * Hands `watch` the RTC sends a reload resumed that hand over to WS after admission (P4), once this page owns the
     * durable work and before the carrier's durable lane claims any of its work or its checkpoint lane starts a batch.
     */
    async watchResumedFallbacks(watch: (resumed: readonly ALMessage[]) => void): Promise<void> {
        await Promise.all([
            this.multicast.watchResumedFallbacks(watch),
            this.dependencies.edgeDelivery?.resumeSavedSends(watch)
        ]);
    }

    async enqueueOutboxIfAbsent(
        msg: ALMessage,
        carrierGap: RtcCarrierGapAdmission
    ): Promise<ALOutboundEnqueueResult> {
        return await this.dependencies.edgeDelivery?.admitSend(msg, carrierGap) ??
            await this.multicast.enqueueLegIfAbsent(msg, carrierGap);
    }

    async setLocalMediaStream(stream: MediaStream): Promise<void> {
        this.status.localMediaStream = stream;

        for (const peer of this.peersByPeerId.values()) {
            await peer.media.setLocalMediaStream(stream);
            peer.media.setLocalAudioEnabled(this.status.localAudioEnabled);
            peer.media.setLocalVideoEnabled(this.status.localVideoEnabled);
        }
    }

    setLocalAudioEnabled(enabled: boolean): void {
        this.status.localAudioEnabled = enabled;

        for (const peer of this.peersByPeerId.values()) {
            peer.media.setLocalAudioEnabled(enabled);
        }
    }

    setLocalVideoEnabled(enabled: boolean): void {
        this.status.localVideoEnabled = enabled;

        for (const peer of this.peersByPeerId.values()) {
            peer.media.setLocalVideoEnabled(enabled);
        }
    }

    stopLocalMedia(kind: 'audio' | 'video' | 'all'): void {
        for (const peer of this.peersByPeerId.values()) {
            peer.media.stopLocalMedia(kind);
        }
    }

    setMediaPolicy(policy: QRtcMediaPolicy): void {
        this.status.mediaPolicy = policy;

        for (const peer of this.peersByPeerId.values()) {
            peer.connection.applyMediaPolicy(policy);
        }
    }
}

export function createDefaultWebRtcRxStreamerService(input: WebRtcRxStreamerService.Input): WebRtcRxStreamerService {
    const creationNow = input.creationNow ?? Temporal.Now.instant;
    return new WebRtcRxStreamerService({
        multicast: input.multicast,
        publicationCrypto: input.publicationCrypto,
        sessionId: input.sessionId,
        inboundRuntime: createDefaultALInboundRuntimeResources({
            nowMs: input.nowEpochMs,
            workNowMs: input.workNowEpochMs,
            stores: input.inboundStores,
            volatileStores: input.inboundVolatileStores,
            queueEngine: input.queueEngine,
            selfPeerId: input.sessionId,
            toInboxEntry: (message) =>
                QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.RTC_INBOX, creationNow()),
            durableWorkOwnership: input.durableWorkOwnership
        }),
        epochNow: input.nowEpochMs ?? Date.now,
        rttCreationNowEpochMs: input.rttCreationNowEpochMs ?? input.nowEpochMs ?? Date.now,
        heartbeat: input.heartbeat ?? {
            maxMissedPings: defaultMaxMissedPings,
            pingFrequencyMsecs: defaultPingFrequencyMsecs
        },
        roomAuthorityRefresh: input.roomAuthorityRefresh,
        inboundDiagnostics: input.inboundDiagnostics,
        onDataAdmission: input.onDataAdmission,
        onResyncRequired: input.onResyncRequired,
        onOrderingSkip: input.onOrderingSkip,
        appHandOvers: input.appHandOvers ?? AL_SESSION_NO_APP_HAND_OVERS,
        edgeDelivery: input.edgeDelivery
    });
}
