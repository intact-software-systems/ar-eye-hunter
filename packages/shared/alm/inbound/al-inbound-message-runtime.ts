import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../al-contracts/al-control-type-ids.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { type ALControlAcceptance, type ALNackPayload } from '../../al-contracts/al-control.ts';
import { decodeALMessageValue, type ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import { type ALMessageDropReasonCode, type ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey, type ALOrderingTrackSnapshot } from '../../al-contracts/al-runtime.ts';
import { isALDirectLiveValue } from '../../al-contracts/publication/is-al-direct-live-value.ts';
import type { StateScope } from '../../api/state-types.ts';
import type { QueueBoxResourceEntryRepository } from '../../queuebox/queue-box-types.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { Either } from '../../resilience/Either.ts';
import type { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import {
    isALControlIdentityConflict,
    type ALControlIdentityConflict
} from '../delivery/al-control-identity-conflict.ts';
import type { ALStorageHealth } from '../storage/al-storage-health.ts';
import type { ALStorageReadiness } from '../storage/al-storage-readiness.ts';
import type { ALStorageRecoveryLane, ALStorageRecoveryReporter } from '../storage/al-storage-recovery-reporter.ts';
import type { ALStorageUnavailable } from '../storage/al-storage-unavailable.ts';
import type { ALVolatileSessionBudget } from '../volatile-budget/al-volatile-session-budget.ts';
import type { ALDurableWorkOwnership } from '../work/al-durable-work-ownership.ts';
import type { ALOrderingObserver } from './admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundAdmissionStore, ALInboundPlanner } from './al-inbound-admission-store.ts';
import type { ALInboundDuplicateCause } from './al-inbound-planner-snapshot.ts';
import type { ALInboundResyncRequired } from './al-inbound-resync-required.ts';
import {
    recordALInboundAdmissionOutcome,
    type ALInboundRuntimeDiagnosticsSink
} from './al-inbound-runtime-diagnostics.ts';
import { toALDeliveryCarrier, toALInboundSourcePeerId } from './al-inbound-source-validation.ts';
import type { ALInboundAcknowledgementEvidence } from './control/al-inbound-acknowledgement-evidence.ts';
import type { ALInboundControlAdmissionResult } from './control/al-inbound-control-admission.ts';
import { isALOriginAcknowledgement } from './control/is-al-origin-acknowledgement.ts';
import { sendALInboundIdentityConflictNack } from './control/send-al-inbound-identity-conflict-nack.ts';
import { toALControlHandOverAcceptance } from './control/to-al-control-hand-over-acceptance.ts';
import { toALInboundRuntimeAdmissionFromControl } from './control/to-al-inbound-runtime-admission-from-control.ts';
import { admitALInboundVolatileBudget } from './lane/admit-al-inbound-volatile-budget.ts';
import type { ALInboundParkLosses } from './lane/al-inbound-park-losses.ts';
import { ALInboundStoreLane } from './lane/al-inbound-store-lane.ts';
import { resolveALInboundStoreDurability } from './lane/resolve-al-inbound-store-durability.ts';
import { ALInboundLiveValues } from './live-value/al-inbound-live-values.ts';
import type { ALNewestLiveValues } from './live-value/al-newest-live-values.ts';
import {
    type ALInboundEffectPreparationDependencies
} from './prepare-al-inbound-commit-bundle.ts';
import {
    readALInboundMessageAuthorization,
    toALInboundReceiver,
    type ALInboundReceiver
} from './read-al-inbound-message-authorization.ts';
import type { ALInboundReceiptProofs } from './receipt-proof/sign-al-inbound-receipt-controls.ts';
import type { ALInboundOrderingSkip } from './session-conversation/al-inbound-ordering-skip.ts';
import type { ALSessionAppHandOvers } from './session-conversation/al-session-app-hand-overs.ts';

export interface ALInboundRuntimeStores {
    readonly admissionStore: ALInboundAdmissionStore;
    readonly workQueue: QueueBoxResourceEntryRepository;
    /** Records the storage failures and the commits of the lanes over this pair; absent where no storage failure reaches. */
    readonly storageHealth?: ALStorageHealth;
    /**
     * Creates one carrier lane's recovery reporter: both carriers' lanes share the session's pair, and each
     * reports its own first work batch. Absent for a pair that recovers nothing (memory, PostgreSQL).
     */
    readonly createStorageRecovery?: (lane: ALStorageRecoveryLane) => ALStorageRecoveryReporter;
}

/** The session's inbound memory pair: nothing in it survives the document, and each lane over it sweeps it. */
export interface ALVolatileInboundRuntimeStores extends ALInboundRuntimeStores {
    evictExpired(): void;
    readonly budget: ALVolatileSessionBudget | undefined;
    /** Both carriers of the session read it, so an older value is known whichever carrier brought the newest. */
    readonly newestLiveValues: ALNewestLiveValues;
}

export namespace ALInboundMessageRuntime {
    export type Source =
        | {
            readonly kind: 'rtc-peer';
            readonly peerId: string;
            readonly groupRecipientPeerIds?: readonly string[];
            readonly snapshotVersion?: number;
        }
        | {
            readonly kind: 'ws-client';
            readonly peerId: string;
            readonly authenticatedScope: StateScope;
            readonly groupRecipientPeerIds?: readonly string[];
        }
        | { readonly kind: 'trusted-server'; };

    /** A source a peer sent from: a peer's control is forwarded back over the carrier it names. */
    export type PeerSource = Exclude<Source, { readonly kind: 'trusted-server'; }>;

    /** The parent a relay holding nothing of a message forwards a child's gap NACK to, and the relays it grants it. */
    export interface GapNackParent {
        readonly source: PeerSource;
        /** One fewer than the live sessions of the room whose layout names the parent, as a leaf grants. */
        readonly relayHops: number;
    }

    export type Acceptance =
        | { readonly kind: 'admitted' | 'resync-required' | 'disposed' | 'pending-admission'; }
        /**
         * `own-echo`: at a WS client, its own message the server echoed back, which it never plans. `handed-on`: a copy
         * of a direct message the session's record of hand-overs still names.
         */
        | { readonly kind: 'duplicate'; readonly cause: ALInboundDuplicateCause | 'own-echo' | 'handed-on'; }
        | {
            readonly kind: 'not-admitted';
            readonly reason: string;
            /** The plan's drop code; absent for a refusal before any plan (expiry, storage, a terminated retention). */
            readonly dropReasonCode?: ALMessageDropReasonCode;
        }
        | { readonly kind: 'control'; readonly handled: boolean; };

    /** What ingress decided; a control its store could not persist is answered as an unhandled control. */
    export type Admission =
        | Acceptance
        | { readonly kind: 'unpersisted-control'; readonly unavailable: ALStorageUnavailable; };

    /** A control the store could not persist, so it wrote nothing. */
    export type UnpersistedControl = Readonly<{ kind: 'storage-unavailable'; }> & ALStorageUnavailable;

    export type PendingAuthority =
        | {
            readonly kind: 'authorized';
            readonly source: Source;
            /** The room snapshot version the source's audience was read at; absent when the authority read no room audience. */
            readonly snapshotVersion?: number;
        }
        | { readonly kind: 'retry'; readonly retryAfterMs: number; }
        | { readonly kind: 'rejected'; };

    /** A kept message its replay admitted, under the authority that replay ran its attempt with. */
    export interface ReplayedAdmission {
        readonly msg: ALMessage;
        readonly source: Source;
        /** The source the message was kept under, with the audience it captured at ingress. */
        readonly pendingSource: Source;
        readonly snapshotVersion: number | undefined;
    }

    export interface Clock {
        nowMs(): number;
    }

    export interface Resources {
        /** The durable pair, and the only one of a runtime without `volatileStores`. */
        readonly admissionStore: ALInboundAdmissionStore;
        readonly workQueue: QueueBoxResourceEntryRepository;
        /** The health of the durable pair; `undefined` for a pair no storage failure reaches (memory, PostgreSQL). */
        readonly storageHealth: ALStorageHealth | undefined;
        /** The durable pair's recovery, one reporter per lane; `undefined` for a pair that recovers nothing (memory, PostgreSQL). */
        readonly createStorageRecovery: ((lane: ALStorageRecoveryLane) => ALStorageRecoveryReporter) | undefined;
        /** The memory pair a volatile message goes to; `undefined` keeps one backend for every message. */
        readonly volatileStores: ALVolatileInboundRuntimeStores | undefined;
        /** Read for the live values that `readLiveValueConsumers` names consumers of, and for no other message. */
        readonly newestLiveValues: ALNewestLiveValues;
        readonly effectPreparation: ALInboundEffectPreparationDependencies;
        readonly effectWorkerId: string;
        readonly clock: Clock;
        /** Queue scheduling, measurements and mandatory releases remain available during retirement. */
        readonly workClock: Clock;
        readonly random: () => number;
        readonly queueEngine: InboxOutboxEngine;
        readonly ownsQueueEngine: boolean;
        /** Which runtime of the session drains the durable pair; only the durable lane takes it. */
        readonly durableWorkOwnership: ALDurableWorkOwnership;
    }

    /** A retried copy of an admitted message, owed to these child hops only, sent as its own attempt. */
    export interface RetriedCopy {
        readonly msg: ALMessage;
        readonly fromPeerId: string;
        readonly toPeerIds: readonly string[];
        readonly attemptIdentity: string;
    }

    export interface ForwardMessageInputDto {
        readonly msg: ALMessage;
        readonly fromPeerId: string;
        readonly plan: ALMessageHandlingPlan;
        readonly source: Source;
    }

    export interface Dependencies extends Resources {
        /** The carrier this runtime admits from and delivers on; it claims only that carrier's work rows. */
        readonly carrier: ALDeliveryCarrier;
        /** Which tracks this runtime observes: a session's own copies, or every track it orders as its clients' hop. */
        readonly orderingObserver: ALOrderingObserver;
        readonly planIncomingMessage: ALInboundPlanner;
        /**
         * Awaited on each message object before this runtime plans it, so a carrier's synchronous planner reads
         * that object's publication proof verdict. Absence means the carrier's planner reads no proof verdict.
         */
        readonly verifyPublicationProof?: (msg: ALMessage) => Promise<boolean>;
        /** Rechecks asynchronous ingress authority before pending data enters conditional admission. */
        readonly readPendingAdmissionAuthority?: (
            msg: ALMessage,
            source: Source,
            /** How long ago the message was kept, which is not the age of the message. */
            waitedMs: number
        ) => Promise<PendingAuthority>;
        readonly dispatchInboxEntry: (
            entry: ResourceEntry,
            plan: ALMessageHandlingPlan,
            source: Source
        ) => Promise<void | 'completed' | 'retry'>;
        /** Absence means the supplied dispatcher is ready for every local message. */
        readonly canDispatchMessage?: (msg: ALMessage) => boolean;
        /**
         * The consumers registered now that take a live value, which each is handed in the turn the value arrived; none
         * while the value must wait for one. Absence means every message takes a lane, as at the WS server.
         */
        readonly readLiveValueConsumers?: ALInboundLiveValues.Dependencies['readConsumers'];
        /** Sends the control messages of one batch as one outbound admission, or a single one alone. */
        readonly sendControlMessages: (msgs: readonly ALMessage[]) => Promise<void>;
        /**
         * Answers `storage-unavailable` when the outbound store could not persist the control: a replay claim retries.
         * Answers the outbound owner's identity-conflict refusal, which this runtime answers the control's sender for.
         */
        readonly onControlMessage?: (
            msg: ALMessage,
            acceptance: ALControlAcceptance
        ) => Promise<void | UnpersistedControl | ALControlIdentityConflict>;
        readonly forwardMessage?: (input: ForwardMessageInputDto) => Promise<void | 'completed' | 'retry'>;
        /** Absence means a retried copy of an admitted message is never forwarded again. */
        readonly forwardRetriedCopy?: (copy: RetriedCopy) => Promise<void | 'completed' | 'retry'>;
        /**
         * Whom the lane passed the message on to over a layout it has replaced since, while it waited for the named one
         * (D1439); `undefined` for any other message. Absence means the lane waits for no layout.
         */
        readonly readHeldRouteServedPeerIds?: (msg: ALMessage) => readonly string[] | undefined;
        /** Absence means the configured transport can forward every message. */
        readonly canForwardMessage?: (msg: ALMessage) => boolean;
        /** Absence means no relay here ever loses its recorded parent, so only the origin re-parents a row. */
        readonly isRoomPeerPresent?: (msg: ALMessage, peerId: string) => boolean;
        /**
         * `undefined`: no upstream peer resolves now, so the renewal goes to the peer its gap was first reported to.
         * A runtime with no overlay (WS) passes `() => undefined` at its composition root.
         */
        readonly readUpstreamPeerId: (msg: ALMessage) => string | undefined;
        /**
         * The relays a gap NACK about `msg` may pass from this peer, read from the live sessions of its room
         * (`computeALGapNackRelayHops`) once its presence names this peer, the origin and every one of `pathPeerIds`, and
         * the wire ceiling otherwise. A leaf reads it with none when it reports the gap and at every renewal; a relay
         * with the child the NACK came from and the peer it forwards it to. A runtime with no overlay (WS) passes
         * `() => AL_GAP_NACK_RELAY_HOP_LIMIT` at its composition root.
         */
        readonly readGapNackRelayHops: (msg: ALMessage, pathPeerIds: readonly string[]) => number;
        /**
         * Whether `peerId`, the peer a gap was first reported to, is a connected neighbour of the layout this lane
         * replaced while it still forwards over that one, so a renewal keeps asking it unless the accepted layout links
         * this peer to the origin. A runtime with no overlay (WS) passes `() => false` at its composition root.
         */
        readonly isRoutedPeerReady: (msg: ALMessage, peerId: string) => boolean;
        /**
         * Whether `peerId` is this lane's child in the accepted layout of the message's room: a neighbour there on no
         * route toward its origin. A runtime with no overlay (WS) passes `() => false` at its composition root.
         */
        readonly isLayoutChildPeer: (msg: ALMessage, peerId: string) => boolean;
        /**
         * The parent this relay forwards a child's gap NACK to when it holds neither a row nor a copy of the message, as
         * a new parent after a reshape does: its upstream peer toward the NACK's origin, while the NACK's sender is its
         * child in the accepted layout; `undefined` when no layout routes it. Absence means this lane relays no such NACK.
         */
        readonly readGapNackParent?: (nack: ALNackPayload) => ALInboundMessageRuntime.GapNackParent | undefined;
        /** Absence means this runtime relays origin-addressed controls for no peer. */
        readonly readRelayedAckRejection?: ALInboundReceiver['readRelayedAckRejection'];
        /** Absence means this runtime relays no session's NACK or repair to the origin it names. */
        readonly readRelayedRepairRequestRejection?: ALInboundReceiver['readRelayedRepairRequestRejection'];
        /**
         * Receives each message this runtime admits `resync-required`, or rejects at its ordered release, after
         * its NACK commits. Absence means no recovery owner exists anywhere: the server's case.
         */
        readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
        /**
         * Hears each range of a conversation a session skips, in its place among the deliveries around it
         * (`tellALInboundOrderingSkip`). Only a session's lanes (`addressed`) tell skips; the WS server's never look.
         */
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        /**
         * The messages this tab handed its consumers (`ALSessionAppHandOvers`), which a session's lanes note and read to
         * tell a copy no claim may hand on unfinished; the WS server, whose lanes never ask, passes
         * `AL_SESSION_NO_APP_HAND_OVERS`.
         */
        readonly appHandOvers: ALSessionAppHandOvers;
        /**
         * Receives each kept message a replay of this runtime admitted, after its commit and before that replay's
         * work batch returns. Absence means nothing follows a replay's admission.
         */
        readonly onReplayAdmitted?: (admitted: ReplayedAdmission) => Promise<void>;
        /**
         * Hears what ingress decided about each data message, once decided. Absence means nothing follows it: a server,
         * which keeps no receiver's losses.
         */
        readonly onDataAdmission?: (msg: ALMessage, admission: Admission) => void;
        /** How this composition authenticates the ACKs and NACKs its counted recipient sends about itself. */
        readonly receiptProofs: ALInboundReceiptProofs;
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        /** Absence means this runtime counts no lost park: a browser's park is its own local record. */
        readonly parkLosses?: ALInboundParkLosses;
    }
}

/**
 * One carrier's inbound owner. It validates every arrival and routes it to a store lane; each lane
 * admits, retains and delivers over its own store pair.
 *
 * - At a page, a live value (`isALDirectLiveValue`) takes no lane: `ALInboundLiveValues` hands it on as it arrives.
 * - Any other data message goes to the lane `resolveALInboundStoreDurability(msg)` names: `durable` exactly
 *   when the envelope's normalized durability is `local-inbox`. The decision reads the envelope alone, so
 *   every copy and retry of one message resolves to the same lane.
 * - An acknowledgement of a message this peer originated is `not-handled` and reads no store: the
 *   origin keeps no inbound decision surface for its own message.
 * - Any other control goes to the volatile lane first, and to the durable lane when that lane answers
 *   `not-handled`, which writes nothing: a control about a durable message costs one memory read
 *   before its IndexedDB admission. A control the memory lane handles never reaches IndexedDB; a late
 *   or unresolved one (its rows swept, or from a peer its owner index does not name) costs one IndexedDB read.
 * - Duplicate detection is per lane: a msgId the memory lane admitted is invisible to the IndexedDB
 *   lane, and the reverse. The lane is fixed by the envelope, so a copy of one message always meets
 *   its first admission.
 * - An ordering or supersedence track whose messages declare different durabilities is split between
 *   the lanes; no caller declares one that way.
 * - The volatile lane's worker id is `${effectWorkerId}/volatile`. It sweeps its expired rows from its
 *   own work round, at most once per `AL_VOLATILE_STORE_EVICTION_INTERVAL_MS` of its clock.
 */
export class ALInboundMessageRuntime {
    private readonly durable: ALInboundStoreLane;
    private readonly volatile: ALInboundStoreLane | undefined;
    private readonly liveValues: ALInboundLiveValues | undefined;
    private disposed = false;

    private readonly dependencies: ALInboundMessageRuntime.Dependencies;
    private readonly receiver: ALInboundReceiver;

    constructor(dependencies: ALInboundMessageRuntime.Dependencies) {
        this.dependencies = dependencies;
        this.receiver = toALInboundReceiver(
            dependencies.effectPreparation.selfPeerId,
            dependencies.readRelayedAckRejection,
            dependencies.readRelayedRepairRequestRejection
        );
        this.durable = new ALInboundStoreLane({
            lane: 'durable',
            stores: dependencies,
            workerId: dependencies.effectWorkerId,
            evictExpired: undefined,
            durableWorkOwnership: dependencies.durableWorkOwnership,
            runtime: dependencies,
            receiver: this.receiver
        });
        this.volatile = dependencies.volatileStores === undefined ? undefined : new ALInboundStoreLane({
            lane: 'volatile',
            stores: dependencies.volatileStores,
            workerId: `${dependencies.effectWorkerId}/volatile`,
            evictExpired: dependencies.volatileStores.evictExpired,
            durableWorkOwnership: undefined,
            runtime: dependencies,
            receiver: this.receiver
        });
        this.liveValues = dependencies.readLiveValueConsumers === undefined
            ? undefined
            : new ALInboundLiveValues({ ...dependencies, readConsumers: dependencies.readLiveValueConsumers });
        if (dependencies.ownsQueueEngine) {
            void this.ready().catch((error) => console.error('Inbound QueueBox startup failed', error));
        }
    }

    /** What the storage of the durable lane answered; the memory pair of the volatile lane is always ready. */
    async ready(): Promise<ALStorageReadiness.Outcome> {
        const [durable] = await Promise.all([this.durable.ready(), this.volatile?.ready()]);
        return durable;
    }

    /** Every lane cancels before any join, so producers cannot keep another lane alive. */
    async dispose(): Promise<void> {
        this.disposed = true;
        this.liveValues?.dispose();
        const disposed = await Promise.allSettled([this.durable.dispose(), this.volatile?.dispose()]);
        for (const outcome of disposed) {
            if (outcome.status === 'rejected') {
                throw outcome.reason;
            }
        }
    }

    async admitIncomingMessage(
        value: unknown,
        source: ALInboundMessageRuntime.Source,
        planIncomingMessage: ALInboundPlanner = this.dependencies.planIncomingMessage
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        if (this.disposed) {
            return Either.ofRight({ kind: 'disposed' });
        }
        const decoded = decodeALMessageValue(value);
        if (decoded.left) {
            return Either.ofLeft(decoded.left);
        }
        const msg = decoded.right!;
        const admitted = await this.admitDecodedMessage(msg, source, planIncomingMessage);
        this.recordAdmissionOutcome(msg, source, admitted);
        return admitted.mapRight(toALInboundAcceptance);
    }

    /** A consumer was registered: it may take the live values that waited for one. */
    releaseLiveValues(): void {
        this.liveValues?.release();
    }

    /**
     * A data message its ingress authority cannot judge yet, already decoded and validated at that ingress: kept as
     * a pending admission whose replay re-authorizes it until it is judged or its deadline passes.
     */
    async retainIncomingMessage(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source
    ): Promise<ALInboundMessageRuntime.Acceptance> {
        await this.ready();
        if (this.disposed) {
            return { kind: 'disposed' };
        }
        const lane = this.resolveDataLane(msg);
        const retained = await lane.retainData(msg, source, this.dependencies.planIncomingMessage);
        if (lane === this.volatile) {
            this.recordVolatileBudget(msg, retained);
        }
        this.recordAdmissionOutcome(msg, source, Either.ofRight(retained));
        return retained;
    }

    /** The live position on `msg`'s ordering track of the lane that admits it; undefined for a message on no track. */
    async readOrderingSnapshot(msg: ALMessage): Promise<ALOrderingTrackSnapshot | undefined> {
        const trackKey = toALOrderingTrackKey(msg);
        if (this.disposed || trackKey === undefined) {
            return undefined;
        }
        return await this.resolveDataLane(msg).readOrderingSnapshot(trackKey, this.dependencies.clock.nowMs());
    }

    /**
     * The lifetime the store a data message's lane writes it to gives a message that names no deadline: that store's
     * own `durableEffectTtlMs`. The lane is the one `admitIncomingMessage` and `retainIncomingMessage` choose.
     */
    resolveDurableEffectTtlMs(msg: ALMessage): number {
        return this.resolveDataLane(msg).getDurableEffectTtlMs();
    }

    /** A value that never decoded has no identity to record. */
    private recordAdmissionOutcome(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        admitted: Either<ALMessageRejection, ALInboundMessageRuntime.Admission>
    ): void {
        recordALInboundAdmissionOutcome(this.dependencies.diagnostics, {
            workerId: this.dependencies.effectWorkerId,
            msg,
            carrier: toALDeliveryCarrier(source),
            fromPeerId: toALInboundSourcePeerId(source, msg),
            admitted
        });
        if (admitted.right !== undefined && !isALControlTypeId(msg.payload.typeId)) {
            this.dependencies.onDataAdmission?.(msg, admitted.right);
        }
    }

    private async admitDecodedMessage(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planIncomingMessage: ALInboundPlanner
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Admission>> {
        const authorization = await readALInboundMessageAuthorization(msg, source, this.receiver);
        if (authorization.left) {
            return Either.ofLeft(authorization.left);
        }
        if (this.liveValues !== undefined && isALDirectLiveValue(msg)) {
            const taken = await this.liveValues.admit(msg, source);
            this.recordVolatileBudget(msg, taken);
            return Either.ofRight(taken);
        }
        await this.ready();
        if (this.disposed) {
            return Either.ofRight({ kind: 'disposed' });
        }
        if (isALControlTypeId(msg.payload.typeId)) {
            return Either.ofRight(await this.admitControlMessage(msg, source));
        }
        const lane = this.resolveDataLane(msg);
        const admitted = await lane.admitData(msg, source, planIncomingMessage);
        if (lane === this.volatile) {
            this.recordVolatileBudget(msg, admitted.right);
        }
        return admitted;
    }

    /** What the session keeps in memory alone counts against its budget: the volatile lane's messages and live values. */
    private recordVolatileBudget(
        msg: ALMessage,
        acceptance: ALInboundMessageRuntime.Acceptance | undefined
    ): void {
        admitALInboundVolatileBudget({
            msg,
            acceptance,
            budget: this.dependencies.volatileStores?.budget,
            nowMs: this.dependencies.clock.nowMs()
        });
    }

    /** The lane the envelope's durability names, or the only lane of a runtime with one backend. */
    private resolveDataLane(msg: ALMessage): ALInboundStoreLane {
        return this.volatile === undefined || resolveALInboundStoreDurability(msg) === 'durable'
            ? this.durable
            : this.volatile;
    }

    private async admitControlMessage(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source
    ): Promise<ALInboundMessageRuntime.Admission> {
        const diagnostics = this.dependencies.diagnostics;
        const evidence = diagnostics?.acknowledgementCapture?.evidence.tryCreate({
            msg,
            carrier: toALDeliveryCarrier(source),
            sink: diagnostics,
            workerId: this.dependencies.effectWorkerId
        });
        let result: ALInboundMessageRuntime.Admission | undefined;
        try {
            const terminalOrigin = isALOriginAcknowledgement(msg, this.dependencies.effectPreparation.selfPeerId);
            if (terminalOrigin) {
                evidence?.originBypass();
            }
            const admitted = terminalOrigin
                ? { kind: 'not-handled' as const }
                : await this.admitControlInLanes(msg, source, evidence);
            const handedOver = admitted.kind === 'pending-control' || admitted.kind === 'storage-unavailable'
                ? undefined
                : await this.handOverControl(msg, admitted);
            result = toALInboundRuntimeAdmissionFromControl(admitted, handedOver);
            return result;
        }
        finally {
            evidence?.publishAssociation('ingress', result?.kind ?? 'threw');
        }
    }

    /**
     * A control this runtime refused because a parked control of other content holds its identity is not handed over;
     * its sender is told so, as it is when the outbound owner refuses it the same way.
     */
    private async handOverControl(
        msg: ALMessage,
        admitted: Exclude<
            ALInboundControlAdmissionResult,
            Readonly<{ kind: 'pending-control' | 'storage-unavailable'; }>
        >
    ): Promise<ALInboundMessageRuntime.UnpersistedControl | undefined> {
        const acceptance = toALControlHandOverAcceptance(admitted);
        const handedOver = this.disposed || acceptance === undefined
            ? undefined
            : await this.dependencies.onControlMessage?.(msg, acceptance) || undefined;
        await sendALInboundIdentityConflictNack(
            this.dependencies,
            msg,
            isALControlIdentityConflict(admitted) ? admitted : handedOver
        );
        return handedOver?.kind === 'storage-unavailable' ? handedOver : undefined;
    }

    /** Memory first, so a control the memory lane handles never reaches IndexedDB. */
    private async admitControlInLanes(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        evidence: ALInboundAcknowledgementEvidence | undefined
    ): Promise<ALInboundControlAdmissionResult> {
        const volatile = await this.volatile?.admitControl(msg, source, evidence);
        return volatile === undefined || volatile.kind === 'not-handled'
            ? await this.durable.admitControl(msg, source, evidence)
            : volatile;
    }
}

/** The carrier reads a control its store could not persist as one it did not handle. */
function toALInboundAcceptance(admission: ALInboundMessageRuntime.Admission): ALInboundMessageRuntime.Acceptance {
    return admission.kind === 'unpersisted-control' ? { kind: 'control', handled: false } : admission;
}
