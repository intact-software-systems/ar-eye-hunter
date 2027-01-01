import { Temporal } from '@js-temporal/polyfill';
import { onTestFinished } from 'vitest';

import { closeBrowserTransportResources } from '@shared-web/browser/connection/close-browser-transport-resources.ts';
import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALServerControlMessage } from '@shared/al-contracts/al-control-type-ids.ts';
import {
    decodeALControlMessage,
    type ALPeerControlMessage,
    type ALPendingAckSnapshot
} from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createDefaultEdgeConfirmationJoin, type EdgeConfirmationJoin } from '@shared/alm/edge-delivery/edge-confirmation-join.ts';
import { EdgeCopyOutcomes } from '@shared/alm/edge-delivery/edge-copy-outcomes.ts';
import { EdgeDelivery } from '@shared/alm/edge-delivery/edge-delivery.ts';
import { createVolatileALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type {
    ALInboundMessageRuntime,
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundControlSubject } from '@shared/alm/inbound/control/al-inbound-control-rows.ts';
import type { ALOutboundPendingAckRef } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundEnqueueResult,
    ALOutboundMessageRuntime,
    ALOutboundRuntimeDiagnosticsEvent,
    ALOutboundRuntimeStores,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage, type ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { toALVolatileSessionQosProvider } from '@shared/alm/volatile-budget/to-al-volatile-session-qos-provider.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import * as shared from '@shared/mod.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import type { RtcGrantedTopicReader } from '@shared/multicast/publication/rtc-granted-topic-reader.ts';
import { RtcPublicationProofVerifier } from '@shared/multicast/publication/rtc-publication-proof-verifier.ts';
import type { RtcTopicSubscriptionReader } from '@shared/multicast/publication/rtc-topic-subscription-reader.ts';
import { readRtcGroupSnapshotByRef, readRtcOutboundObservation } from '@shared/multicast/read-rtc-outbound-observation.ts';
import { computeRtcRoomSnapshotAdmission, type RtcRoomSnapshotAdmission } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { isRtcRouteNeed, RTC_ROUTE_NEED_TYPE, type RtcRouteNeed } from '@shared/multicast/route-need/rtc-route-need.ts';
import { RtcRouteNeeds } from '@shared/multicast/route-need/rtc-route-needs.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    findAcceptedOverlayById,
    readableLayoutTransitionsCache,
    readablePlannedOverlayCache,
    reconcileAcceptedOverlayIdentity,
    setCurrentAcceptedServerOverlayById,
    setCurrentPlannedServerOverlayById,
    setReplacedLayoutNeeded
} from '@shared/repository/overlays-repository.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { reconcileGroupSnapshotAcceptedLayout } from '@shared/services/group-snapshot-rtc-sync.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { toPublicationVerificationCrypto, type PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import {
    createPassThroughTransportFaultPort,
    type TransportFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type NativeRtcConnectionFixture,
    type SimulatedNativeRtcDataChannel
} from '../native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import { waitForOwnedQueueWork } from '../wait-for-owned-queue-work.ts';
import { NO_RTC_GRANTED_TOPICS } from './rtc-granted-topic-reader-fixtures.ts';
import { createDeviceTimers, createOriginOverlay, SERVED_REPLACED_LAYOUT_OVERLAP_MS, writeAcceptedServerOverlay } from './rtc-origin-overlay-fixture.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

export interface RtcRelayOverlayFixtureInput {
    readonly selfPeerId: string;
    readonly snapshot: GroupSnapshot;
    /** The overlay neighbours of the relay: its parent and its children, each with an open channel. */
    readonly neighbourPeerIds: readonly string[];
    /** The neighbours of `neighbourPeerIds` whose channel is still opening until `openEdge`; absent, none. */
    readonly openingPeerIds?: readonly string[];
    /**
     * The layout the session holds accepted from the start, with no layout replaced; absent, every neighbour as a
     * next hop. A test's "previous" layout belongs here: an accept of it would record the starting layout as replaced.
     */
    readonly initialOverlay?: OverlayInfo;
    /** The session's durable inbound pair; absent, an in-memory pair (a storage test hands an IndexedDB one). */
    readonly inboundStores?: ALInboundRuntimeStores;
    /** The session's memory pair a volatile message is admitted to; absent, every admission uses one in-memory pair. */
    readonly inboundVolatileStores?: ALVolatileInboundRuntimeStores;
    /** The session's outbound pair, which a page that takes over from another one shares; absent, an in-memory pair. */
    readonly outboundStores?: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** The session's pair for `local-checkpoint` sends, which the page after a reload restores; absent, they go to `outboundStores`. */
    readonly checkpointStores?: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** Whether the page owns the session's durable work; absent, it does. */
    readonly durableWorkOwnership?: ALDurableWorkOwnership;
    /** How far the relay's device clock runs ahead of the server's; absent, they agree. */
    readonly deviceAheadMs?: number;
    /** The provider the composition hands the manager; absent, the capabilities of the carrier alone. */
    readonly qosProvider?: ALQosInputProvider;
    /** The keys the overlay is cached under; absent, the bare room id. The browser sender reads the scoped key. */
    readonly overlayIds?: readonly string[];
    /** The server-served overlap the session was connected with; absent, the served default of 15 s. */
    readonly replacedLayoutOverlapMs?: number;
    /** The transport faults the relay's overlay reads; absent, a pass-through port. */
    readonly faultPort?: TransportFaultPort;
    /** The page's granted topics; absent, none, so every frame is admitted by its room alone. */
    readonly grantedTopics?: RtcGrantedTopicReader;
    /** The relay page's own key, with which it verifies granted frames and signs its receipts; absent, the room key. */
    readonly publicationCrypto?: PublicationCrypto;
    /** The tab's held subscription tokens; absent, none is active. */
    readonly topicSubscriptions?: RtcTopicSubscriptionReader;
    /** How long the relay's room snapshot stays readable without a renewal; absent, for ever. */
    readonly groupCacheTtlMs?: number;
    /** What a refused copy waits for before it is admitted again; absent, a refusal is final. */
    readonly roomAuthorityRefresh?: shared.WebRtcRxStreamerService.RoomAuthorityRefresh;
    /** Hears what became of each copy the relay received; absent, nothing follows it. */
    readonly onDataAdmission?: ALInboundMessageRuntime.Dependencies['onDataAdmission'];
    /** Whether the session's receipted sends go the way their two ends own, and by which times; absent, it knows no such frame. */
    readonly edgeDelivery?: RelayEdgeDeliveryInput;
    /** Also told every settlement of this session's sends, as a browser session's delivery feed is; absent, only recorded. */
    readonly onSettlement?: (settlement: ALDeliverySettlement) => void;
    /** What the session's memory pairs count in, and its planner reads, as a browser page's do; absent, nothing is counted. */
    readonly volatileBudget?: ALVolatileSessionBudget;
}

interface RelayEdgeDeliveryInput extends Pick<EdgeDelivery.Dependencies, 'sends' | 'policy'> {
    /** How long another task of the page's engine takes to answer whether it has work, as one that reads storage does. */
    readonly otherTaskAnswerMs: number;
}

/** A real RTC receive pipeline for one relay: inbound admission, the relay row, and its own forwarding. */
export interface RtcRelayOverlayFixture {
    receive(message: ALMessage, fromPeerId: string): Promise<void>;
    /** Receives each of `messages` from `fromPeerId` in order, then waits once for the work they queued. */
    receiveEach(messages: readonly ALMessage[], fromPeerId: string): Promise<void>;
    readSent(peerId: string): Promise<readonly ALMessage[]>;
    /** Every frame sent to `peerId` as it crossed the link, once the work queued for it has settled. */
    readSentFrames(peerId: string): Promise<readonly string[]>;
    /** Hands the session one frame as its channel does, and waits for none of the work it queues. */
    receiveFrame(frame: string, fromPeerId: string): Promise<void>;
    /** What `readSent` answers, as it is now: for a test in which a row stays claimed over an open channel. */
    getSent(peerId: string): readonly ALMessage[];
    /** Compares the session's layout with its open channels, as the browser does after each pass of its group manager. */
    observeRouteNeeds(): void;
    /** What the session asked `peerId` for, in send order. */
    getSentRouteNeeds(peerId: string): readonly RtcRouteNeed[];
    receiveRouteNeed(need: RtcRouteNeed, fromPeerId: string): Promise<void>;
    /** The ACKs and NACKs this session sent `peerId`, in send order. */
    readSentControls(peerId: string): Promise<readonly ALPeerControlMessage[]>;
    /** The messages this session delivered to its own inbox, in arrival order. */
    readonly delivered: readonly ALMessage[];
    /** What this session's app heard, in order: each copy delivered, as its seq, and each skip it was told. */
    readonly heard: readonly string[];
    /** Admits a message this session sends, as the browser sender hands it to the RTC carrier; a leg holds by default. */
    enqueue(message: ALMessage, carrierGap?: RtcCarrierGapAdmission): Promise<ALOutboundEnqueueResult>;
    /** As the browser asks of a page that leaves its room. */
    flushConfirmations(): void;
    /** Ends the session's connection with the function that ends a browser page's; what it sent until then stays readable. */
    endConnection(): Promise<void>;
    /** Replaces the room this relay sees, as a membership change reaches it. */
    acceptSnapshot(snapshot: GroupSnapshot): void;
    /** Adds another room of this relay, with the layout it holds accepted there. */
    acceptOtherRoom(snapshot: GroupSnapshot, overlay: OverlayInfo): void;
    /** Opens this session's channel to a neighbour named in `openingPeerIds`. */
    openEdge(peerId: string): Promise<void>;
    /** The session's lane to `peerId`, as its outbound carrier sends over it. */
    readLane(peerId: string): QRtcDataChannel;
    /** Leaves the session without what it knew of the room's sessions. */
    forgetSnapshot(): void;
    /** Hands what arrives to `onMessage` in place of `delivered`; undefined leaves the session without a listener. */
    listen(onMessage: ((message: ALMessage) => Promise<void>) | undefined): void;
    /** Cancels a send of this session, as its handle does. */
    cancel(message: ALMessage): void;
    /** Hands a send of this session to another carrier, as its fallback does. */
    handOver(msgId: string): Promise<void>;
    /**
     * Starts the work a page before this one left stored, as the page's connect does before it takes any frame, and hands
     * `watch` the sends among it that have a fallback carrier.
     */
    resumeStoredWork(watch?: (resumed: readonly ALMessage[]) => void): Promise<void>;
    /** Disposes the session's inbound and outbound runtimes, as a page that closes does: a held message is let go. */
    dispose(): Promise<void>;
    /** Closes this session's channel to `peerId`, as a neighbour that left or restarted does. */
    closeEdge(peerId: string): Promise<void>;
    /** Replaces the layout this relay holds accepted, as the server's promotion of a new layout reaches it. */
    acceptOverlay(overlay: OverlayInfo): void;
    /** Replaces the layout this relay holds planned (the server's published plan), and records no transition. */
    acceptPlannedOverlay(overlay: OverlayInfo): void;
    /**
     * Promotes `overlay` as the browser does when a group snapshot names the layout it already has planned: that one
     * takes the place of the accepted one at once (`reconcileAcceptedOverlayIdentity`).
     */
    acceptSnapshotPromotion(snapshot: GroupSnapshot, overlay: OverlayInfo): void;
    /**
     * Accepts a group snapshot that names a new accepted layout as the browser's snapshot sync does: the named one takes
     * the accepted slot when this session received it. When the snapshot came first, the session keeps the layout it
     * holds until `acceptOverlay` delivers the named one. A snapshot that names no layout, a removed one or an older one
     * empties the slot.
     */
    acceptSnapshotBeforeLayout(snapshot: GroupSnapshot): void;
    /** Forwards `message`, received from `fromPeerId`, as the receive pipeline's relay row does, and waits for the work it queued. */
    forward(message: ALMessage, fromPeerId: string): Promise<void>;
    /** Re-sends an admitted message's copy to the child hops `copy` names, as the relay's inbound retry does. */
    forwardRetriedCopy(copy: ALInboundMessageRuntime.RetriedCopy): Promise<void>;
    /** Every inbound diagnostic event the relay's receive pipeline emitted, in order. */
    readonly diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[];
    /** Every diagnostic event the relay's own outbound runtime, which carries its forwards, emitted, in order. */
    readonly outboundDiagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
    /** Every settlement the relay's own outbound runtime stated for the copies it forwarded, in order. */
    readonly outboundSettlements: readonly ALDeliverySettlement[];
    /** The store the relay's outbound runtime commits its forwards' admissions to. */
    readonly outboundAdmissionStore: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>['admissionStore'];
    /** The relay's outbound row for a message it forwarded; absent when none is kept. */
    readOutboundMessage(msgId: string): Promise<ALStoredOutboundMessage | undefined>;
    /** The relay's outbound receipt row for a message it forwarded; absent when none is kept. */
    readOutboundReceipt(receipt: ALOutboundPendingAckRef): Promise<ALOutboundPendingAckSnapshot | undefined>;
    /** The relay row a control from `subject.fromPeerId` about `subject.msgId` would read; absent when none is kept. */
    readPendingAck(subject: ALInboundControlSubject): Promise<ALPendingAckSnapshot | undefined>;
    /**
     * The room admission's verdict now for a copy of `message` from `fromPeerId`, over this session's room, accepted
     * layout and recorded transition: the cause a refusal's diagnostic does not carry.
     */
    readRoomAdmission(message: ALMessage, fromPeerId: string): RtcRoomSnapshotAdmission;
}

/** A relay session's inbound memory pair together with the admission map it writes, which a test reads back. */
export interface ObservedVolatileInboundPair {
    readonly state: ALAdmissionMemoryState;
    readonly stores: ALVolatileInboundRuntimeStores;
}

/** What a page without a pair for saved sends gives edge delivery. */
export const NO_SAVED_SENDS: EdgeDelivery.Dependencies['savedSends'] = {
    isOwned: () => false,
    acceptReceipt: () => {},
    acceptEnd: () => {},
    remove: () => {},
    onRestoredDo: async () => {}
};

interface RtcRelayOverlayResources {
    readonly groups: LatestRepository<string, GroupSnapshot>;
    readonly overlays: LatestRepository<string, OverlayInfo>;
    readonly overlayRepositories: RepositoryManager;
    readonly overlayIds: readonly string[];
    readonly outboundResources: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>;
    readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsEvent[];
    readonly outboundSettlements: readonly ALDeliverySettlement[];
    readonly multicast: shared.WebRtcOverlayMulticastManager;
    readonly edgeOutcomes: EdgeCopyOutcomes;
    readonly confirmationJoin: EdgeConfirmationJoin | undefined;
    readonly selfPeerId: string;
    readonly replacedLayoutOverlapMs: number;
}

namespace RtcRelayOverlaySession {
    export interface Dependencies extends RtcRelayOverlayResources {
        readonly connection: NativeRtcConnectionFixture;
        readonly service: shared.WebRtcRxStreamerService;
        readonly inboundStores: ALInboundRuntimeStores;
        readonly diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[];
        readonly heard: string[];
        readonly neighbourPeerIds: readonly string[];
        readonly openingPeerIds: readonly string[];
    }
}

class RtcRelayOverlaySession implements RtcRelayOverlayFixture {
    private readonly dependencies: RtcRelayOverlaySession.Dependencies;
    private readonly ready: Promise<void[]>;
    private readonly routeNeeds: RtcRouteNeeds;
    readonly delivered: ALMessage[] = [];
    readonly heard: string[];
    readonly diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[];
    readonly outboundDiagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
    readonly outboundSettlements: readonly ALDeliverySettlement[];
    readonly outboundAdmissionStore: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>['admissionStore'];
    /** By neighbour, from the end of the connection on, which forgets its peers. */
    private endedChannels: ReadonlyMap<string, SimulatedNativeRtcDataChannel> = new Map();

    constructor(dependencies: RtcRelayOverlaySession.Dependencies) {
        this.dependencies = dependencies;
        this.diagnostics = dependencies.diagnostics;
        this.heard = dependencies.heard;
        this.outboundDiagnostics = dependencies.outboundDiagnostics;
        this.outboundSettlements = dependencies.outboundSettlements;
        this.outboundAdmissionStore = dependencies.outboundResources.admissionStore;
        const { connection, service } = dependencies;
        service.setRttReportingPeerIds([]);
        service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                this.delivered.push(message);
                this.heard.push(String(message.ordering?.seq));
            }
        });
        this.routeNeeds = startRouteNeeds(dependencies);
        this.ready = Promise.all(dependencies.neighbourPeerIds.map((peerId) => {
            connection.service.ensurePeerConnectionStarted(peerId, true);
            const peer = connection.service.readPeer(peerId);
            if (peer === undefined) {
                throw new Error('The RTC relay neighbour was not created.');
            }
            service.addPeer(peer);
            return dependencies.openingPeerIds.includes(peerId)
                ? Promise.resolve()
                : connection.nativePeer(peerId).channels[0].open();
        }));
    }

    async receive(message: ALMessage, fromPeerId: string): Promise<void> {
        await this.receiveEach([message], fromPeerId);
    }

    async receiveEach(messages: readonly ALMessage[], fromPeerId: string): Promise<void> {
        await this.ready;
        const { connection, inboundStores } = this.dependencies;
        for (const message of messages) {
            await connection.nativePeer(fromPeerId).channels[0].receive(JSON.stringify(message));
        }
        await waitForOwnedQueueWork(inboundStores.workQueue);
        await this.waitForOutboundWork();
    }

    private async waitForOutboundWork(): Promise<void> {
        const { workQueue, volatileStores, checkpointStores } = this.dependencies.outboundResources;
        for (const queue of [workQueue, volatileStores?.workQueue, checkpointStores?.workQueue]) {
            if (queue !== undefined) {
                await waitForOwnedQueueWork(queue, (entry) => this.isHeldForClosedChannel(entry));
            }
        }
    }

    async readSent(peerId: string): Promise<readonly ALMessage[]> {
        await this.readSentFrames(peerId);
        return this.getSent(peerId);
    }

    async readSentFrames(peerId: string): Promise<readonly string[]> {
        await this.waitForOutboundWork();
        return this.getSentFrames(peerId);
    }

    async receiveFrame(frame: string, fromPeerId: string): Promise<void> {
        await this.ready;
        await this.dependencies.connection.nativePeer(fromPeerId).channels[0].receive(frame);
    }

    getSent(peerId: string): readonly ALMessage[] {
        return this.getSentFrames(peerId).filter((frame) => !isRtcRouteNeed(JSON.parse(frame))).map(decodePersistedALMessage);
    }

    observeRouteNeeds(): void {
        this.routeNeeds.observeRooms();
    }

    getSentRouteNeeds(peerId: string): readonly RtcRouteNeed[] {
        return this.getSentFrames(peerId).map((frame) => JSON.parse(frame)).filter(({ type }) => type === RTC_ROUTE_NEED_TYPE);
    }

    async receiveRouteNeed(need: RtcRouteNeed, fromPeerId: string): Promise<void> {
        await this.dependencies.connection.nativePeer(fromPeerId).channels[0].receive(JSON.stringify(need));
    }

    private getSentFrames(peerId: string): readonly string[] {
        const channel = this.endedChannels.get(peerId) ?? this.dependencies.connection.nativePeer(peerId).channels[0];
        return channel.sent.map(String);
    }

    /** Whether the row is a copy to a neighbour whose channel is closed: the relay holds it until the channel opens. */
    private isHeldForClosedChannel(entry: ResourceEntry): boolean {
        const { payload } = JSON.parse(entry.resource);
        const peerId: string | undefined = payload?.prepared?.forwarding?.nextHopPeerIds?.[0];
        return payload?.kind === 'send-prepared' && peerId !== undefined &&
            this.dependencies.connection.service.readPeer(peerId)?.channel?.readHealth().readyState !== 'open';
    }

    async readSentControls(peerId: string): Promise<readonly ALPeerControlMessage[]> {
        return (await this.readSent(peerId)).flatMap((message) => {
            const control = decodeALControlMessage(message).right;
            return control === undefined || isALServerControlMessage(control) ? [] : [control];
        });
    }

    async enqueue(message: ALMessage, carrierGap: RtcCarrierGapAdmission = 'hold'): Promise<ALOutboundEnqueueResult> {
        await this.ready;
        return await this.dependencies.service.enqueueOutboxIfAbsent(message, carrierGap);
    }

    flushConfirmations(): void {
        this.dependencies.service.flushConfirmations();
    }

    async endConnection(): Promise<void> {
        const { connection, service, multicast, neighbourPeerIds } = this.dependencies;
        this.endedChannels = new Map(neighbourPeerIds.map((peerId) => [peerId, connection.nativePeer(peerId).channels[0]]));
        await closeBrowserTransportResources({
            rtcRxStreamer: service,
            webRtcConnectionService: connection.service,
            webRtcOverlayMulticastManager: multicast
        });
    }

    acceptSnapshot(snapshot: GroupSnapshot): void {
        this.dependencies.groups.accept('room', snapshot);
    }

    forgetSnapshot(): void {
        this.dependencies.groups.delete('room');
    }

    acceptOtherRoom(snapshot: GroupSnapshot, overlay: OverlayInfo): void {
        const { groupId } = snapshot.group;
        this.dependencies.groups.accept(groupId, snapshot);
        writeAcceptedServerOverlay(groupId, overlay, this.dependencies.overlayRepositories);
        this.dependencies.overlays.accept(groupId, overlay);
    }

    async openEdge(peerId: string): Promise<void> {
        await this.ready;
        await this.dependencies.connection.nativePeer(peerId).channels[0].open();
    }

    readLane(peerId: string): QRtcDataChannel {
        const lane = this.dependencies.connection.service.readPeer(peerId)?.channel;
        if (lane === undefined) {
            throw new Error(`No lane to ${peerId}`);
        }
        return lane;
    }

    listen(onMessage: ((message: ALMessage) => Promise<void>) | undefined): void {
        this.dependencies.service.removeInboxMessageCallback('*');
        if (onMessage !== undefined) {
            this.dependencies.service.onAllInboxMessagesDo({ onMessage });
        }
    }

    cancel(message: ALMessage): void {
        this.dependencies.service.cancelOutbox(message.id.msgId, message.id.traceId);
    }

    async handOver(msgId: string): Promise<void> {
        await this.dependencies.service.handOverOutbox(msgId);
    }

    async resumeStoredWork(watch: (resumed: readonly ALMessage[]) => void = () => {}): Promise<void> {
        await this.dependencies.service.watchResumedFallbacks(watch);
    }

    async dispose(): Promise<void> {
        this.dependencies.service.dispose();
        await this.dependencies.multicast.dispose();
    }

    async closeEdge(peerId: string): Promise<void> {
        await this.ready;
        await this.dependencies.connection.nativePeer(peerId).channels[0].close();
    }

    acceptOverlay(overlay: OverlayInfo): void {
        for (const overlayId of this.dependencies.overlayIds) {
            writeAcceptedServerOverlay(overlayId, overlay, this.dependencies.overlayRepositories);
            this.dependencies.overlays.accept(overlayId, overlay);
        }
    }

    acceptPlannedOverlay(overlay: OverlayInfo): void {
        for (const overlayId of this.dependencies.overlayIds) {
            setCurrentPlannedServerOverlayById(overlayId, overlay, this.dependencies.overlayRepositories);
        }
    }

    acceptSnapshotPromotion(snapshot: GroupSnapshot, overlay: OverlayInfo): void {
        this.acceptSnapshot(snapshot);
        for (const overlayId of this.dependencies.overlayIds) {
            setCurrentPlannedServerOverlayById(overlayId, overlay, this.dependencies.overlayRepositories);
            reconcileAcceptedOverlayIdentity({
                overlayId,
                roomRef: snapshot.group,
                acceptedIdentity: snapshot.group.acceptedLayoutIdentity ?? undefined,
                manager: this.dependencies.overlayRepositories
            });
            this.dependencies.overlays.accept(overlayId, overlay);
        }
    }

    acceptSnapshotBeforeLayout(snapshot: GroupSnapshot): void {
        this.acceptSnapshot(snapshot);
        const { overlayIds, overlayRepositories, overlays } = this.dependencies;
        for (const overlayId of overlayIds) {
            reconcileGroupSnapshotAcceptedLayout({
                snapshot,
                overlayId,
                repositories: overlayRepositories
            });
            const accepted = findAcceptedOverlayById(overlayId, overlayRepositories);
            if (accepted === undefined) {
                overlays.delete(overlayId);
            }
            else {
                overlays.accept(overlayId, accepted);
            }
        }
    }

    async forward(message: ALMessage, fromPeerId: string): Promise<void> {
        await this.ready;
        await this.dependencies.multicast.forwardIfRequired(message, fromPeerId);
        await waitForOwnedQueueWork(this.dependencies.outboundResources.workQueue);
    }

    async forwardRetriedCopy(copy: ALInboundMessageRuntime.RetriedCopy): Promise<void> {
        await this.dependencies.multicast.forwardRetriedCopy(copy);
        await waitForOwnedQueueWork(this.dependencies.outboundResources.workQueue);
    }

    async readOutboundMessage(msgId: string): Promise<ALStoredOutboundMessage | undefined> {
        return await this.dependencies.outboundResources.admissionStore.readStoredMessage(msgId);
    }

    async readOutboundReceipt(receipt: ALOutboundPendingAckRef): Promise<ALOutboundPendingAckSnapshot | undefined> {
        return await this.dependencies.outboundResources.admissionStore.readPendingAck(receipt);
    }

    async readPendingAck(subject: ALInboundControlSubject): Promise<ALPendingAckSnapshot | undefined> {
        return (await this.dependencies.inboundStores.admissionStore.readControlDecisionSurface(subject))?.pendingAck;
    }

    readRoomAdmission(message: ALMessage, fromPeerId: string): RtcRoomSnapshotAdmission {
        const { groups, overlays, overlayRepositories, selfPeerId, replacedLayoutOverlapMs } = this.dependencies;
        const observation = readRtcOutboundObservation({
            message,
            groupCache: groups,
            overlayCache: overlays,
            layoutTransitionsCache: readableLayoutTransitionsCache(overlayRepositories),
            plannedOverlayCache: readablePlannedOverlayCache(overlayRepositories),
            replacedLayoutOverlapMs,
            connectedPeerIds: [],
            nowMs: Date.now()
        });
        return computeRtcRoomSnapshotAdmission({
            message,
            snapshot: observation.room,
            overlay: observation.overlay,
            layoutChanges: observation.layoutChanges,
            selfPeerId,
            fromPeerId,
            recipientPeerId: undefined,
            ingressHopVerdict: 'judged',
            nowMs: observation.nowMs
        });
    }
}

function startRouteNeeds(dependencies: RtcRelayOverlaySession.Dependencies): RtcRouteNeeds {
    const { connection, groups, overlayIds, overlays, overlayRepositories, replacedLayoutOverlapMs, selfPeerId } = dependencies;
    const layoutTransitions = readableLayoutTransitionsCache(overlayRepositories);
    const routeNeeds = new RtcRouteNeeds({
        selfPeerId,
        readRooms: () => [groups.read('room')!],
        connections: connection.service,
        prolongConnections: () => {},
        acceptedOverlays: overlays,
        layoutTransitions,
        setReplacedLayoutNeeded: ({ transition: { replaced }, neededForMs }) => {
            // The fixture keeps the room's one layout under each of its ids.
            for (const overlayId of overlayIds) {
                const transition = layoutTransitions.read(overlayId)!
                    .find((entry) => entry.replaced.overlayVersion === replaced.overlayVersion)!;
                setReplacedLayoutNeeded({ overlayId, transition, neededForMs, manager: overlayRepositories });
            }
        },
        replacedLayoutOverlapMs,
        nowEpochMs: Date.now,
        timers: createDefaultTimers()
    });
    routeNeeds.start();
    onTestFinished(() => routeNeeds.stop());
    return routeNeeds;
}

export function createRtcRelayOverlayFixture(input: RtcRelayOverlayFixtureInput): RtcRelayOverlayFixture {
    const nativeRuntime = installNativeRtcRuntime();
    onTestFinished(() => nativeRuntime.dispose());
    const connection = createNativeRtcConnectionFixture(
        {
            sessionId: input.selfPeerId,
            token: 'test-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
            dataChannelName: 'test',
            rtcSignalingTopicId: 'rtc-signaling'
        },
        nativeRuntime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    onTestFinished(() => connection.dispose());
    const publicationCrypto = input.publicationCrypto ?? ROOM_PUBLICATION_CRYPTO;
    const resources = createDefaultRelayOverlayResources(input, connection, publicationCrypto);
    const inboundStores = input.inboundStores ?? shared.createDefaultInMemoryALInboundRuntimeStores();
    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const heard: string[] = [];
    const service = shared.createDefaultWebRtcRxStreamerService({
        multicast: resources.multicast,
        publicationCrypto,
        sessionId: input.selfPeerId,
        inboundStores,
        inboundVolatileStores: input.inboundVolatileStores ??
            (input.volatileBudget && { ...createObservedVolatileInboundPair(input.selfPeerId).stores, budget: input.volatileBudget }),
        roomAuthorityRefresh: input.roomAuthorityRefresh,
        onDataAdmission: input.onDataAdmission,
        inboundDiagnostics: (event) => diagnostics.push(event),
        onOrderingSkip: (skip) => heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`),
        edgeDelivery: input.edgeDelivery && createRelayEdgeDelivery(input.selfPeerId, input.edgeDelivery, resources)
    });
    onTestFinished(() => service.dispose());
    return new RtcRelayOverlaySession({
        ...resources,
        connection,
        service,
        inboundStores,
        diagnostics,
        heard,
        neighbourPeerIds: input.neighbourPeerIds,
        openingPeerIds: input.openingPeerIds ?? []
    });
}

function createRelayEdgeDelivery(
    selfSessionId: string,
    { sends, policy, otherTaskAnswerMs }: RelayEdgeDeliveryInput,
    { multicast, edgeOutcomes, confirmationJoin, outboundResources, outboundDiagnostics }: RtcRelayOverlayResources
): EdgeDelivery {
    const queueEngine = new InboxOutboxEngine();
    const finished = Promise.withResolvers<void>();
    queueEngine.includeTask('other', {
        name: 'other',
        maxConcurrency: () => 1,
        isWork: async () => {
            if (otherTaskAnswerMs > 0) {
                await Promise.race([finished.promise, new Promise((resolve) => setTimeout(resolve, otherTaskAnswerMs))]);
            }
            return false;
        },
        runnable: () => Promise.resolve(),
        ongoingTasks: []
    });
    queueEngine.start();
    onTestFinished(async () => {
        finished.resolve();
        await queueEngine.stop();
    });
    return new EdgeDelivery({
        selfSessionId,
        sends,
        policy,
        carrier: multicast,
        confirmationJoin,
        outcomes: edgeOutcomes,
        settlements: (settlement) => edgeOutcomes.accept(settlement),
        savedSends: outboundResources.checkpointStores?.edgeSavedSends ?? NO_SAVED_SENDS,
        diagnostics: (event) => outboundDiagnostics.push(event),
        queueEngine,
        nowMs: Date.now,
        random: () => 0,
        newStreamId: () => crypto.randomUUID()
    });
}

/** The relay session's memory pair under `namespace`, whose admission map the test reads back. */
export function createObservedVolatileInboundPair(namespace: string): ObservedVolatileInboundPair {
    const state = createInMemoryALAdmissionState(
        new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()))
    );
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    return {
        state,
        stores: {
            admissionStore: createVolatileALInboundAdmissionStore({
                nowMs: Date.now,
                namespace,
                backend,
                orderingTrackTtlMs: 5 * 60_000,
                supersedenceTrackTtlMs: 5 * 60_000,
                retention: normalizeALRuntimeStoreRetention(),
                maxOrderingTracks: undefined,
                maxDeliveredMarkers: undefined
            }),
            workQueue: backend.workQueue,
            evictExpired: () => backend.evictExpired(),
            budget: undefined
        }
    };
}

function createBudgetedOutboundPair(
    sessionId: string,
    budget: ALVolatileSessionBudget
): ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage> {
    const clocks = { nowMs: Date.now, workNowMs: Date.now };
    return createVolatileALOutboundRuntimeStores(
        { canonicalScope: `browser-session:${sessionId}`, decodePrepared: decodeALOutboundTransportMessage, ...clocks },
        createVolatileALOutboundMemory(clocks, budget)
    );
}

function createDefaultRelayOverlayResources(
    input: RtcRelayOverlayFixtureInput,
    connection: NativeRtcConnectionFixture,
    publicationCrypto: PublicationCrypto
): RtcRelayOverlayResources {
    const groups = new LatestRepository<string, GroupSnapshot>({ ttlMs: input.groupCacheTtlMs });
    onTestFinished(() => groups.dispose());
    groups.accept('room', input.snapshot);
    const overlays = new LatestRepository<string, OverlayInfo>();
    onTestFinished(() => overlays.dispose());
    const overlayIds = input.overlayIds ?? ['room'];
    const overlayRepositories = new RepositoryManager();
    configureTestCacheRepositories(overlayRepositories, () => Date.now());
    for (const overlayId of overlayIds) {
        const initialOverlay = input.initialOverlay ?? createOriginOverlay(input.neighbourPeerIds);
        overlays.accept(overlayId, initialOverlay);
        setCurrentAcceptedServerOverlayById(overlayId, initialOverlay, overlayRepositories);
    }
    const outboundResources = createDefaultALOutboundRuntimeResources({
        decodePrepared: decodeALOutboundTransportMessage,
        stores: input.outboundStores,
        volatileStores: input.volatileBudget && createBudgetedOutboundPair(input.selfPeerId, input.volatileBudget),
        checkpointStores: input.checkpointStores,
        durableWorkOwnership: input.durableWorkOwnership,
        holdsResumedFallbacks: input.checkpointStores !== undefined
    });
    const replacedLayoutOverlapMs = input.replacedLayoutOverlapMs ?? SERVED_REPLACED_LAYOUT_OVERLAP_MS;
    const outboundDiagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const outboundSettlements: ALDeliverySettlement[] = [];
    const confirmationJoin = createDefaultEdgeConfirmationJoin(input.edgeDelivery?.policy, Date.now);
    const edgeOutcomes = new EdgeCopyOutcomes((settlement) => {
        outboundSettlements.push(settlement);
        input.onSettlement?.(settlement);
    });
    const multicast = new shared.WebRtcOverlayMulticastManager({
        quotaNow: Date.now,
        timers: createDeviceTimers(input.deviceAheadMs ?? 0),
        creationNow: Temporal.Now.instant,
        connectionService: connection.service,
        groupCache: groups,
        overlayCache: overlays,
        layoutTransitionsCache: readableLayoutTransitionsCache(overlayRepositories),
        plannedOverlayCache: readablePlannedOverlayCache(overlayRepositories),
        replacedLayoutOverlapMs,
        multicasterFactory: (overlayId) => new shared.WebRtcOverlayMulticastService(overlayId, connection.service),
        qosProvider: toALCarrierQosInputProvider(
            AL_RTC_OVERLAY_CAPABILITIES,
            input.volatileBudget === undefined
                ? input.qosProvider
                : toALVolatileSessionQosProvider(input.qosProvider ?? {}, input.volatileBudget, Date.now)
        ),
        outboundDiagnostics: (event) => outboundDiagnostics.push(edgeOutcomes.toMessageDiagnostic(event)),
        outboundSettlements: (settlement) => edgeOutcomes.accept(settlement),
        outboundRuntime: outboundResources,
        circuitBreaker: toCircuitBreaker(),
        rateLimiter: toRateLimiter(),
        faultPort: input.faultPort ?? createPassThroughTransportFaultPort(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        grantedTopics: input.grantedTopics ?? NO_RTC_GRANTED_TOPICS,
        publicationCrypto,
        publicationVerifier: new RtcPublicationProofVerifier({
            crypto: toPublicationVerificationCrypto(publicationCrypto.kind === 'available' ? publicationCrypto.subtle : undefined),
            findGroupSnapshot: (groupRef) => readRtcGroupSnapshotByRef(groups, groupRef)
        }),
        topicSubscriptions: input.topicSubscriptions ?? NO_RTC_TOPIC_SUBSCRIPTIONS,
        selfPrincipalId: input.selfPeerId,
        confirmationJoin
    });
    onTestFinished(() => multicast.dispose());
    return {
        groups,
        overlays,
        overlayRepositories,
        overlayIds,
        outboundResources,
        outboundDiagnostics,
        outboundSettlements,
        multicast,
        edgeOutcomes,
        confirmationJoin,
        selfPeerId: input.selfPeerId,
        replacedLayoutOverlapMs
    };
}
