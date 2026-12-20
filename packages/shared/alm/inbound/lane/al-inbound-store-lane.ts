import { Temporal } from '@js-temporal/polyfill';
import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey, type ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { NonRetryableException } from '../../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { BoundedConcurrencyAdmission } from '../../../resilience/bounded-concurrency-admission.ts';
import { Either } from '../../../resilience/Either.ts';
import { createDefaultBackgroundTimers } from '../../../resilience/timers.ts';
import { toError } from '../../../resilience/to-error.ts';
import { AL_VOLATILE_STORE_EVICTION_INTERVAL_MS } from '../../ALStoreRetention.ts';
import { ALStorageReadiness } from '../../storage/al-storage-readiness.ts';
import type { ALStorageRecoveryReporter } from '../../storage/al-storage-recovery-reporter.ts';
import {
    isALDurableWorkShared,
    toALDurableWorkLaneOwnership,
    type ALDurableWorkOwnership
} from '../../work/al-durable-work-ownership.ts';
import {
    AL_WORK_PROBE_EVERY_ROUND,
    ALWorkLoop,
    toALWorkOutcome,
    type ALWorkAttemptResult,
    type ALWorkBatchDiagnostics,
    type ALWorkClaimResult,
    type ALWorkDiagnostics,
    type ALWorkObservationDeferral,
    type ALWorkReadySelection
} from '../../work/al-work-loop.ts';
import {
    createALWorkQueuePort,
    type ALWorkClaim,
    type ALWorkOutcome,
    type ALWorkQueuePort
} from '../../work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '../../work/al-work-readiness-memory.ts';
import { resolveALWorkEntryDueAtMs } from '../../work/read-al-work-ready-at.ts';
import { retryALInboundLostWrite } from '../admission/retry-al-inbound-lost-write.ts';
import type { ALInboundGapRenewalEffect, ALInboundPlanner } from '../al-inbound-admission-store.ts';
import { ALInboundAdmittedDelivery } from '../al-inbound-admitted-delivery.ts';
import { toALInboundLocalDeliveryEffectId } from '../al-inbound-effect-intent.ts';
import { ALInboundMessageAdmission } from '../al-inbound-message-admission.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '../al-inbound-message-runtime.ts';
import type { ALInboundOrderedDelivery } from '../al-inbound-ordered-delivery.ts';
import type { ALInboundPendingAdmission } from '../al-inbound-pending-admission.ts';
import {
    recordALInboundAdmissionOutcome,
    toALInboundClaimIdentity,
    toALInboundClaimTrace,
    toOldestFirstALInboundDeferredEffects
} from '../al-inbound-runtime-diagnostics.ts';
import { toALDeliveryCarrier, toALInboundSourcePeerId } from '../al-inbound-source-validation.ts';
import {
    AL_INBOUND_HAND_ON_BATCH_AGE_MS,
    AL_INBOUND_WORK_LEASE_MS,
    assertALInboundWorkCarrier,
    decodeALInboundWorkEntry,
    toALInboundWorkKey,
    toALInboundWorkType,
    type ALPersistedInboundEffect
} from '../al-inbound-work-entry.ts';
import type { ALInboundAcknowledgementEvidence } from '../control/al-inbound-acknowledgement-evidence.ts';
import {
    ALInboundControlAdmission,
    resolveALInboundRetriedCopyNextHops,
    type ALInboundControlAdmissionResult,
    type ALInboundPendingControl
} from '../control/al-inbound-control-admission.ts';
import { readALInboundControlReplayRejection } from '../control/read-al-inbound-control-replay-rejection.ts';
import { sendALInboundIdentityConflictNack } from '../control/send-al-inbound-identity-conflict-nack.ts';
import { toALInboundRuntimeAdmissionFromControlReplay } from '../control/to-al-inbound-runtime-admission-from-control.ts';
import { ALInboundGapRenewal } from '../gap-renewal/al-inbound-gap-renewal.ts';
import { computeALGapRenewalStretch } from '../gap-renewal/compute-al-inbound-gap-renewal.ts';
import type { ALInboundReceiver } from '../read-al-inbound-message-authorization.ts';
import {
    AL_INBOUND_WORK_PAGE_SIZE,
    createALInboundWorkSelector,
    type ALInboundClaimedControlSend,
    type ALInboundWorkSelector
} from '../read-al-inbound-work-selection.ts';
import {
    createALInboundConversationLook,
    type ALInboundConversationLook
} from '../session-conversation/al-session-conversation-look.ts';
import type { ALInboundRotationPage } from './al-inbound-rotation-page.ts';
import { toALInboundSuccessionResult } from './claim-al-inbound-ordered-successor.ts';
import {
    AL_INBOUND_ROTATION_WINDOW_UNOPENED,
    computeALInboundRotationWindow,
    type ALInboundRotationWindow
} from './compute-al-inbound-rotation-window.ts';

/** The one grouped send the control claims of a batch share, keyed by the array their selection returned. */
interface ALInboundControlSendRound {
    readonly sends: readonly ALInboundClaimedControlSend[];
    readonly sent: Promise<void>;
}

/** One settled claim's measurements, so the event that reports them is built from one input. */
interface ALInboundClaimSettlement {
    readonly claim: ALWorkClaim;
    readonly effect: ALPersistedInboundEffect;
    readonly outcome: ALWorkOutcome;
    readonly durationMs: number;
    readonly batchStartedAtMs: number;
    readonly startedAtMs: number;
}

interface ALInboundBatchRunOrder {
    readonly batchStartedAtMs: number;
    readonly effectIds: string[];
}

export namespace ALInboundStoreLane {
    export interface Input {
        /** Named on every diagnostic this lane states. */
        readonly lane: ALStoreDurability;
        readonly stores: ALInboundRuntimeStores;
        readonly workerId: string;
        /** The memory pair's sweep; undefined for a lane over a durable pair. */
        readonly evictExpired: (() => void) | undefined;
        /** The session ownership the durable lane's work runs under; undefined for the volatile lane, which owns its memory pair. */
        readonly durableWorkOwnership: ALDurableWorkOwnership | undefined;
        /** Experiment: unordered local deliveries of one batch run up to this many at once; 1 runs every claim serially. */
        readonly unorderedClaimConcurrency: number;
        readonly runtime: ALInboundMessageRuntime.Dependencies;
        /** Who the runtime receives for: a parked control's replay asks its audience checks again. */
        readonly receiver: ALInboundReceiver;
    }
}

/**
 * One store pair of the inbound owner and the work that runs over it: data and control admission, the
 * rotation that delivers what they committed, and its diagnostics. A lane over the memory pair sweeps
 * its own expired rows on its work round.
 */
export class ALInboundStoreLane {
    private readonly input: ALInboundStoreLane.Input;
    private readonly dependencies: ALInboundMessageRuntime.Dependencies;
    private readonly readiness: ALStorageReadiness;
    private readonly admission: ALInboundMessageAdmission;
    private readonly controlAdmission: ALInboundControlAdmission;
    private readonly delivery: ALInboundAdmittedDelivery;
    private readonly gapRenewal: ALInboundGapRenewal;
    /** A session's look at its conversations; none at the WS server, whose gaps keep their timers. */
    private readonly conversationLook: ALInboundConversationLook;
    private readonly workSelector: ALInboundWorkSelector;
    private readonly work: ALWorkLoop<ALInboundOrderedDelivery.Position>;
    /** Bounds the unordered deliveries a batch runs at once; undefined runs every claim serially. */
    private readonly unorderedClaims: BoundedConcurrencyAdmission | undefined;
    private readonly storageRecovery: ALStorageRecoveryReporter | undefined;
    private readonly removeForeignCommitListener: (() => void) | undefined;
    private nextEvictionAtMs = Number.NEGATIVE_INFINITY;
    private rotationWindow: ALInboundRotationWindow = AL_INBOUND_ROTATION_WINDOW_UNOPENED;
    /** The effects the running batch has started, in run order: only this owner holds them decoded. */
    private batchRunOrder: ALInboundBatchRunOrder | undefined;
    private controlRound: ALInboundControlSendRound | undefined;
    private disposed = false;

    constructor(input: ALInboundStoreLane.Input) {
        this.input = input;
        this.dependencies = toALInboundLaneDependencies(input);
        const workPort = createALInboundLaneWorkPort(this.dependencies);
        const gapRenewalStretch = computeALGapRenewalStretch(input.runtime.random);
        const { appHandOvers } = input.runtime;
        this.conversationLook = createALInboundConversationLook({
            ...this.dependencies,
            appHandOvers,
            listsEveryRound: () => isALDurableWorkShared(input.durableWorkOwnership),
            onFirstListed: () => input.stores.storageHealth?.recordConversationsListed(input.runtime.carrier)
        });
        this.admission = new ALInboundMessageAdmission({ ...this.dependencies, workPort, gapRenewalStretch });
        this.gapRenewal = new ALInboundGapRenewal({ ...this.dependencies, workPort, stretch: gapRenewalStretch });
        this.controlAdmission = createALInboundLaneControlAdmission(this.dependencies, workPort);
        this.delivery = new ALInboundAdmittedDelivery({
            ...this.dependencies,
            lane: input.lane,
            appHandOvers,
            conversationLook: this.conversationLook
        });
        const workType = toALInboundWorkType(input.stores.admissionStore.namespace, input.runtime.carrier);
        this.storageRecovery = input.stores.createStorageRecovery?.({
            name: input.runtime.carrier,
            workTypeId: workType
        });
        this.workSelector = createALInboundWorkSelector({
            delivery: this.delivery,
            admissionStore: input.stores.admissionStore,
            orderingObserver: this.dependencies.orderingObserver,
            namespace: input.stores.admissionStore.namespace,
            // Selection schedules work; delivery rechecks authority with the strict runtime clock.
            nowMs: () => this.dependencies.workClock.nowMs(),
            lane: input.lane,
            onRotationCompleted: (rotation) => this.recordCompletedRotation(rotation)
        });
        this.unorderedClaims = input.unorderedClaimConcurrency > 1
            ? new BoundedConcurrencyAdmission({ maxConcurrent: input.unorderedClaimConcurrency })
            : undefined;
        this.work = this.createWorkLoop(workPort, workType);
        this.removeForeignCommitListener = input.durableWorkOwnership?.onForeignCommit(
            workType,
            () => this.applyForeignCommit()
        );
        this.readiness = new ALStorageReadiness({
            openStores: () => input.stores.admissionStore.ready(),
            startWork: () => this.work.ready(),
            storageHealth: input.stores.storageHealth
        });
    }

    async ready(): Promise<ALStorageReadiness.Outcome> {
        return await this.readiness.ready();
    }

    /** The live position this lane's store holds on one ordering track; undefined for none, or while it cannot read. */
    async readOrderingSnapshot(trackKey: string, nowMs: number): Promise<ALOrderingTrackSnapshot | undefined> {
        return await this.readiness.runStoreOperation(
            async () => await this.input.stores.admissionStore.readOrderingSnapshot(trackKey, nowMs),
            () => undefined
        );
    }

    /** The lifetime this lane's store gives a message that names no deadline: its own retention value. */
    getDurableEffectTtlMs(): number {
        return this.input.stores.admissionStore.retention.durableEffectTtlMs;
    }

    async dispose(): Promise<void> {
        this.disposed = true;
        this.removeForeignCommitListener?.();
        this.conversationLook.dispose();
        this.admission.dispose();
        const workDisposed = this.work.dispose();
        this.delivery.dispose();
        const outcomes = await Promise.allSettled([workDisposed, this.readiness.dispose()]);
        const failure = outcomes.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    }

    /** Another runtime of the session admitted to this lane's work type; inbound commits name no rows. */
    applyForeignCommit(): void {
        this.conversationLook.forget();
        this.commitWork();
    }

    /** A message its store cannot persist is not admitted, and it wrote nothing. */
    async admitData(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planIncomingMessage: ALInboundPlanner
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        return await this.readiness.runStoreOperation(
            () => this.admitDataInStore(msg, source, planIncomingMessage),
            () => Either.ofRight({ kind: 'not-admitted', reason: 'storage-unavailable' })
        );
    }

    /**
     * Attempts the admission again at once while its write is lost (`retryALInboundLostWrite`), under the source and
     * the authorization its caller read for this call: for a data message that authorization is a function of the
     * envelope, the source and this runtime's own peer id, so a fresh read would answer the same. A lane disposed before
     * a later attempt's shutdown check, which follows its store read, answers `disposed`, as an arrival during disposal
     * does, and the earlier lost write is not retained; disposed after that check, the attempt either commits or loses
     * its own write, which is then retained.
     */
    private async admitDataInStore(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planIncomingMessage: ALInboundPlanner
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        const attempt = await retryALInboundLostWrite({
            attempt: () => this.admission.attempt(msg, source, planIncomingMessage),
            isLostWrite: (answer) => !this.disposed && answer.right?.kind === 'conflict'
        });
        if (attempt.left) {
            return Either.ofLeft(attempt.left);
        }
        const result = attempt.right!;
        if (result.kind !== 'completed') {
            // An admission that lost every attempt's write is retained, a dropped one included: a bundle that writes
            // nothing never meets the fence, so the rolled-back one carried rows or effects — a NACK among them — that
            // its replay plans afresh against the winner. A lane being disposed makes no further attempt. Only a
            // retention that left a claimable row is announced — `pending-admission`, whether this call wrote the row
            // or found one a previous attempt wrote; a message past its deadline is rejected before the write, or as a
            // row written already expired; and a row in a terminal status holds no work for the worker.
            return Either.ofRight(this.announceRetention(await this.admission.retainPending(result.pending)));
        }
        if (result.wroteWork) {
            this.input.stores.storageHealth?.recordRecoveryPoint(this.dependencies.workClock.nowMs());
            this.commitWork();
        }
        return Either.ofRight(result.acceptance);
    }

    /** A message its ingress authority cannot judge yet, retained for the replay to re-authorize. */
    async retainData(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        planIncomingMessage: ALInboundPlanner
    ): Promise<ALInboundMessageRuntime.Acceptance> {
        return await this.readiness.runStoreOperation(
            async () =>
                this.announceRetention(await this.admission.retainIncomingMessage(msg, source, planIncomingMessage)),
            () => ({ kind: 'not-admitted', reason: 'storage-unavailable' })
        );
    }

    /**
     * Brings each message's local delivery that waits out a retry delay due now. The row keeps its status,
     * attempts and deadline, so the retry schedule and its exhaustion are unchanged; a row claimed, settled
     * or brought due meanwhile is left as it is. Answers the messages whose row it brought due.
     */
    async writeRetainedDeliveriesDueNow(msgs: readonly ALMessage[]): Promise<readonly ALMessage[]> {
        if (this.disposed) {
            return [];
        }
        const broughtDue = await this.readiness.runStoreOperation(
            () => this.writeRetainedDeliveriesDueNowInStore(msgs),
            (): readonly ALMessage[] => []
        );
        if (broughtDue.length > 0) {
            this.work.committed(AL_WORK_UNDESCRIBED_COMMIT);
        }
        return broughtDue;
    }

    private async writeRetainedDeliveriesDueNowInStore(msgs: readonly ALMessage[]): Promise<readonly ALMessage[]> {
        const { admissionStore } = this.input.stores;
        const workType = toALInboundWorkType(admissionStore.namespace, this.input.runtime.carrier);
        const nowMs = this.readNowMs();
        const broughtDue: ALMessage[] = [];
        for (const msg of msgs) {
            if (await this.writeRetainedDeliveryDueNow(toALInboundLocalDeliveryEffectId(msg), workType, nowMs)) {
                broughtDue.push(msg);
            }
        }
        return broughtDue;
    }

    /** One retained delivery row of this lane's carrier, brought due now when it waits out a retry delay. */
    private async writeRetainedDeliveryDueNow(effectId: string, workType: string, nowMs: number): Promise<boolean> {
        const { workQueue, admissionStore } = this.input.stores;
        const observed = await workQueue.getItem(toALInboundWorkKey(admissionStore.namespace, effectId));
        return observed?.typeId === workType && isALInboundRetryDueAfter(observed, nowMs) &&
            await workQueue.replaceIfObserved(observed, toALInboundRetryDueAt(observed, nowMs)) !== null;
    }

    /**
     * A control the lane does not handle or rejects has nothing for the worker to claim; retained work
     * and a commit, which always relays at least the recipient the acknowledgement names, announce one.
     */
    async admitControl(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        evidence?: ALInboundAcknowledgementEvidence
    ): Promise<ALInboundControlAdmissionResult> {
        evidence?.beginAttempt(this.input.lane);
        const admitted = await this.readiness.runStoreOperation(
            () => this.controlAdmission.admit(msg, source, evidence),
            (unavailable): ALInboundControlAdmissionResult => ({ kind: 'storage-unavailable', ...unavailable })
        );
        evidence?.admissionResult(admitted.kind);
        if (admitted.kind === 'pending-control' || admitted.kind === 'committed') {
            this.commitWork();
        }
        return admitted;
    }

    private announceRetention(acceptance: ALInboundMessageRuntime.Acceptance): ALInboundMessageRuntime.Acceptance {
        if (acceptance.kind === 'pending-admission') {
            this.commitWork();
        }
        return acceptance;
    }

    private commitWork(): void {
        this.workSelector.requestHeadRead();
        this.work.committed(AL_WORK_UNDESCRIBED_COMMIT);
    }

    /**
     * A head read a commit was owed can become due at a rotation read, when the commit landed during
     * the head batch before it. Announcing it here gives it the batch this batch's end runs.
     */
    private async selectInboundWork(port: ALWorkQueuePort, pageSize: number): Promise<ALWorkReadySelection> {
        this.evictWhenDue();
        const selection = await this.conversationLook.selectAfter(
            () => this.workSelector.selectReady(port, pageSize),
            () => this.commitWork()
        );
        if (this.workSelector.isHeadReadPending()) {
            this.work.committed(AL_WORK_UNDESCRIBED_COMMIT);
        }
        return selection;
    }

    /**
     * Every engine pass probes, so an idle lane still sweeps its memory pair on its own round. A session's lane answers
     * the earlier of its next work row and its next look.
     */
    private async readNextReadyAtMs(port: ALWorkQueuePort, nowMs: number): Promise<number | undefined> {
        this.evictWhenDue();
        return await this.readiness.readOpenedStore(
            () =>
                this.conversationLook.readNextReadyAtMs(() => this.workSelector.readNextReadyAtMs(port, nowMs), nowMs),
            undefined
        );
    }

    /** The memory pair has no eviction loop of its own: its round sweeps it, at most once per interval. */
    private evictWhenDue(): void {
        const nowMs = this.readNowMs();
        if (this.input.evictExpired === undefined || nowMs < this.nextEvictionAtMs) {
            return;
        }
        this.nextEvictionAtMs = nowMs + AL_VOLATILE_STORE_EVICTION_INTERVAL_MS;
        this.input.evictExpired();
    }

    /**
     * A drained batch is relayed when it touched work; a batch's start, a batch that disposal or a
     * failure ended, and a probe are not relayed at all, and only a drained batch reports the store's
     * recovery. Every engine pass probes every inbound lane, and in the conformance lane every relayed
     * event is a round trip out of the page, so one event per pass roughly doubled that page's
     * traffic and with it its measured per-operation cost -- 8.2 to 20.9 ms/op -- which delayed RTC
     * signaling far enough that the delivery baseline received nothing and the lane failed.
     * Suppressed, the same cell passes at 10-13 ms/op (12.6 measured on the full lane here, 10.3 on
     * the rtc-only run that isolated this relay). The probe's own `durationMs` is still measured and
     * the outbound owners, whose probes are the invalidations they can name, still report theirs.
     */
    private recordWorkDiagnostics(event: ALWorkDiagnostics): void {
        if (event.kind === 'work-batch' && event.end === 'drained') {
            this.storageRecovery?.reportFirstBatch(event.claimedCount);
            this.recordWorkBatch(event);
        }
    }

    /**
     * A batch runs for a page the probe could claim from, or for a commit. One that claimed and
     * rejected nothing -- a commit's page with nothing claimable, or a port that reserved nothing the
     * page cleared -- ran nothing and relays nothing; `rotation-alive` is the rotation's witness.
     */
    private recordWorkBatch(event: ALWorkBatchDiagnostics): void {
        const runOrder = this.batchRunOrder;
        this.batchRunOrder = undefined;
        if (event.claimedCount === 0 && event.rejectedCount === 0) {
            return;
        }
        try {
            this.dependencies.diagnostics?.({
                kind: 'effect-drain',
                lane: this.input.lane,
                workerId: event.workerId,
                durationMs: event.durationMs,
                claimedCount: event.claimedCount,
                completedCount: event.completedCount,
                rescheduledCount: event.rescheduledCount,
                rejectedCount: event.rejectedCount,
                selectionDurationMs: event.selectionDurationMs,
                claimDurationMs: event.claimDurationMs,
                runDurationMs: event.runDurationMs,
                releaseDurationMs: event.releaseDurationMs,
                queueWaitMs: event.queueWaitMs,
                startedAtMs: event.startedAtMs,
                claimedEffectIds: runOrder?.batchStartedAtMs === event.startedAtMs ? runOrder.effectIds : [],
                deferred: toOldestFirstALInboundDeferredEffects(this.workSelector.getUnreservedDue()),
                promoted: this.workSelector.getHandOnCount()
            });
        }
        catch { /* Optional diagnostics cannot change mandatory work. */ }
    }

    /**
     * A committed admission that no drain follows reads the same whether no consumer is registered for
     * its typeId or the rotation stopped running. Completed rotations say which, at most once per idle
     * ceiling, which an idle lane reaches on its own, so the relay costs one event per lane per window;
     * a due row the window's rotations held back rides on the same event rather than one of its own.
     */
    private recordCompletedRotation(rotation: ALInboundRotationPage.CompletedRotation): void {
        const recorded = computeALInboundRotationWindow(this.rotationWindow, rotation);
        this.rotationWindow = recorded.window;
        if (recorded.alive === undefined) {
            return;
        }
        try {
            this.dependencies.diagnostics?.({
                kind: 'rotation-alive',
                lane: this.input.lane,
                workerId: this.input.workerId,
                ...recorded.alive
            });
        }
        catch { /* Optional diagnostics cannot change mandatory work. */ }
    }

    /**
     * One claim, timed and named: the batch above reports the whole drain, and a drain that crawls is
     * only readable once each claim says which message it ran and how long that one took. A row that
     * cannot be decoded, and a claim that throws, name no payload here; the batch still counts them.
     */
    private async runInboundClaim(
        claim: ALWorkClaim,
        batchStartedAtMs: number,
        deferObservation: ALWorkObservationDeferral | undefined
    ): Promise<ALWorkClaimResult<ALInboundOrderedDelivery.Position>> {
        const effect = decodeALInboundWorkEntry(claim.entry, this.input.stores.admissionStore.namespace);
        assertALInboundWorkCarrier(effect, this.dependencies.carrier);
        this.recordClaimStarted(batchStartedAtMs, effect.effectId);
        const startedAtMs = this.dependencies.workClock.nowMs();
        const diagnostics = this.dependencies.diagnostics;
        const evidence = diagnostics?.acknowledgementCapture?.evidence.tryCreateClaim({
            effect,
            claim,
            lane: this.input.lane,
            sink: diagnostics,
            workerId: this.input.workerId,
            batchStartedAtMs,
            claimStartedAtMs: startedAtMs,
            defer: deferObservation
        });
        let settled: ALWorkOutcome['status'] | undefined;
        try {
            const result = await this.runInboundEffect(effect, claim, evidence);
            const outcome = toALWorkOutcome(result);
            this.recordClaimSettled({
                claim,
                effect,
                outcome,
                durationMs: Math.max(0, this.dependencies.workClock.nowMs() - startedAtMs),
                batchStartedAtMs,
                startedAtMs
            });
            settled = outcome.status;
            return result;
        }
        finally {
            evidence?.publishClaim(settled ?? 'threw');
        }
    }

    private async runInboundClaimNotingFailure(
        claim: ALWorkClaim,
        batchStartedAtMs: number,
        deferObservation: ALWorkObservationDeferral | undefined
    ): Promise<ALWorkClaimResult<ALInboundOrderedDelivery.Position>> {
        try {
            return await this.runInboundClaim(claim, batchStartedAtMs, deferObservation);
        }
        catch (error) {
            this.conversationLook.noteFailedRun(toError(error));
            throw error;
        }
    }

    /**
     * Experiment: the batch's unordered local deliveries start together at its start, at most the bound at once, and
     * the work loop awaits each in its turn. Every other claim -- an ordered delivery, a release, a control, a replay,
     * a renewal, a row that cannot be decoded -- is left out, so it runs alone through `runClaim` in the batch's order.
     */
    private runUnorderedClaimGroup(
        unorderedClaims: BoundedConcurrencyAdmission,
        claims: readonly ALWorkClaim[],
        batchStartedAtMs: number,
        deferObservation: ALWorkObservationDeferral | undefined
    ): ReadonlyMap<ALWorkClaim, Promise<ALWorkAttemptResult<ALInboundOrderedDelivery.Position>>> {
        const grouped = new Map<ALWorkClaim, Promise<ALWorkAttemptResult<ALInboundOrderedDelivery.Position>>>();
        for (const claim of claims.filter((candidate) => this.isUnorderedLocalDelivery(candidate))) {
            grouped.set(
                claim,
                unorderedClaims.admit(() =>
                    this.runInboundClaimNotingFailure(claim, batchStartedAtMs, deferObservation)
                )
            );
        }
        return grouped;
    }

    /** A local delivery whose selection observed a message on no ordering track. */
    private isUnorderedLocalDelivery(claim: ALWorkClaim): boolean {
        let effect: ALPersistedInboundEffect;
        try {
            effect = decodeALInboundWorkEntry(claim.entry, this.input.stores.admissionStore.namespace);
        }
        catch {
            return false;
        }
        if (effect.payload.kind !== 'dispatch-local') {
            return false;
        }
        const msg = this.workSelector.getDeliveryObservation(effect.effectId)?.msg;
        return msg !== undefined && (msg.ordering?.seq === undefined || toALOrderingTrackKey(msg) === undefined);
    }

    /** A batch runs its claims one after another under one start, so a new start is a new batch. */
    private recordClaimStarted(batchStartedAtMs: number, effectId: string): void {
        if (this.batchRunOrder?.batchStartedAtMs !== batchStartedAtMs) {
            this.batchRunOrder = { batchStartedAtMs, effectIds: [] };
        }
        this.batchRunOrder.effectIds.push(effectId);
    }

    private recordClaimSettled(settled: ALInboundClaimSettlement): void {
        try {
            // A reservation clears the retry stamp, so a claimed row that had been retried answers from when it was
            // written; the wait a batch reports precisely is the one read before the reservation.
            const dueAtMs = resolveALWorkEntryDueAtMs(settled.claim.entry);
            this.dependencies.diagnostics?.({
                kind: 'claim-settled',
                lane: this.input.lane,
                workerId: this.input.workerId,
                effectId: settled.effect.effectId,
                ...toALInboundClaimIdentity(settled.effect.payload),
                payloadKind: settled.effect.payload.kind,
                durationMs: settled.durationMs,
                attempts: settled.claim.attempts,
                outcome: settled.outcome.status,
                queueWaitMs: Math.max(0, settled.batchStartedAtMs - dueAtMs),
                dueAtMs,
                batchStartedAtMs: settled.batchStartedAtMs,
                startedAtMs: settled.startedAtMs,
                ...toALInboundClaimTrace(settled.effect.payload)
            });
        }
        catch { /* Optional diagnostics cannot change mandatory work. */ }
    }

    /** Under the runtime's worker id, as its ingress stated the retention, on either lane. */
    private recordReplayedAdmission(
        pending: ALInboundPendingAdmission,
        admitted: ALInboundMessageAdmission.ReplayResult['admission']
    ): void {
        if (admitted !== undefined) {
            recordALInboundAdmissionOutcome(this.dependencies.diagnostics, {
                workerId: this.input.runtime.effectWorkerId,
                msg: pending.msg,
                carrier: toALDeliveryCarrier(pending.source),
                fromPeerId: toALInboundSourcePeerId(pending.source, pending.msg),
                admitted
            });
        }
    }

    /**
     * A replay commits inside the batch that claimed it, so the work it wrote is behind the page that
     * batch already read. Announcing it here gives that work a head read in the batch this batch's
     * end runs, instead of the next round the rotation happens to reach.
     */
    private async runInboundEffect(
        effect: ALPersistedInboundEffect,
        claim: ALWorkClaim,
        evidence: ALInboundAcknowledgementEvidence | undefined
    ): Promise<ALWorkClaimResult<ALInboundOrderedDelivery.Position>> {
        const payload = effect.payload;
        if (payload.kind === 'admit-message') {
            const replayed = await this.admission.replay(payload);
            this.recordReplayedAdmission(payload, replayed.admission);
            if (replayed.wroteWork) {
                this.commitWork();
            }
            return toALInboundReplayOutcome(replayed.outcome, this.dependencies.workClock.nowMs());
        }
        if (payload.kind === 'admit-control') {
            return await this.replayControl(payload, evidence);
        }
        if (payload.kind === 'send-control') {
            return await this.sendControlInRound(effect, payload.msg, evidence);
        }
        if (payload.kind === 'renew-gap') {
            return await this.renewGap(effect, payload);
        }
        return toALInboundSuccessionResult(
            await this.delivery.deliver(effect, this.workSelector.getDeliveryObservation(effect.effectId), {
                recovered: claim.recovered,
                getLeaseUntilMs: () => Math.max(claim.leaseUntilMs, this.work.getClaimLeaseUntilMs(claim))
            })
        );
    }

    /**
     * The first control claim of a batch sends every control message that batch reserved, and the
     * rest await that one send. The round is the array the selection returned, so a retried row in a later
     * batch never joins a finished round, and a claim absent from the selected batch sends
     * alone. A batch failure retries each message alone: idempotent admission answers `duplicate` for a
     * message the round already admitted, so partially admitted claims settle independently.
     */
    private async sendControlInRound(
        effect: ALPersistedInboundEffect,
        msg: ALMessage,
        evidence: ALInboundAcknowledgementEvidence | undefined
    ): Promise<ALWorkOutcome> {
        if (this.disposed) {
            return { status: 'retry' };
        }
        if (effect.expireAtTimestamp <= this.readNowMs()) {
            throw new NonRetryableException('Inbound work expired before delivery');
        }
        const sends = this.workSelector.getClaimedControlSends();
        if (!sends.some((send) => send.effectId === effect.effectId)) {
            evidence?.handoffState('single-pending');
            return await this.sendSingleControl(msg, evidence, 'single-returned');
        }
        evidence?.handoffState('batch-pending');
        if (this.controlRound?.sends !== sends) {
            this.controlRound = { sends, sent: this.dependencies.sendControlMessages(sends.map((send) => send.msg)) };
        }
        try {
            await this.controlRound.sent;
            evidence?.handoffState('batch-returned');
        }
        catch {
            evidence?.handoffState('fallback-pending');
            return await this.sendSingleControl(msg, evidence, 'fallback-returned');
        }
        return { status: 'completed' };
    }

    private async sendSingleControl(
        msg: ALMessage,
        evidence: ALInboundAcknowledgementEvidence | undefined,
        returned: 'single-returned' | 'fallback-returned'
    ): Promise<ALWorkOutcome> {
        await this.dependencies.sendControlMessages([msg]);
        evidence?.handoffState(returned);
        return { status: 'completed' };
    }

    /** A renewal writes its work inside the batch that claimed its timer, so it announces that work as a replay does. */
    private async renewGap(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect
    ): Promise<ALWorkOutcome> {
        const renewed = await this.gapRenewal.renew(effect, payload);
        if (renewed.wroteWork) {
            this.commitWork();
        }
        return renewed.outcome;
    }

    /**
     * A storage failure retries this claim once; the inbound admission is already committed, so the retry completes
     * without a second hand-over, and the receipt timeout and the peer's re-ACK heal it.
     */
    private async replayControl(
        payload: ALInboundPendingControl,
        evidence: ALInboundAcknowledgementEvidence | undefined
    ): Promise<ALWorkOutcome> {
        evidence?.beginAttempt(this.input.lane);
        const rejection = await readALInboundControlReplayRejection({
            pending: payload,
            receiver: this.input.receiver,
            admissionStore: this.input.stores.admissionStore,
            nowMs: this.readNowMs()
        });
        if (rejection !== undefined) {
            this.recordReplayedControl(payload, Either.ofLeft(rejection));
            return { status: 'completed' };
        }
        const replayed = await this.controlAdmission.replay(payload, evidence);
        if (replayed.wroteWork) {
            this.commitWork();
        }
        if (this.disposed) {
            return replayed.outcome;
        }
        const handedOver = replayed.admitted.kind === 'committed'
            ? await this.dependencies.onControlMessage?.(payload.msg, replayed.admitted.acceptance)
            : undefined;
        await sendALInboundIdentityConflictNack(this.dependencies, payload.msg, handedOver);
        this.recordReplayedControl(
            payload,
            Either.ofRight(toALInboundRuntimeAdmissionFromControlReplay(replayed.admitted, handedOver))
        );
        return handedOver?.kind === 'storage-unavailable' ? { status: 'retry' } : replayed.outcome;
    }

    /** The row keeps only the carrier the control arrived on, so a replay names no hop. */
    private recordReplayedControl(
        pending: ALInboundPendingControl,
        admitted: Either<ALMessageRejection, ALInboundMessageRuntime.Admission>
    ): void {
        recordALInboundAdmissionOutcome(this.dependencies.diagnostics, {
            workerId: this.input.runtime.effectWorkerId,
            msg: pending.msg,
            carrier: pending.carrier,
            fromPeerId: null,
            admitted
        });
    }

    private createWorkLoop(
        workPort: ALWorkQueuePort,
        workType: string
    ): ALWorkLoop<ALInboundOrderedDelivery.Position> {
        const { input, dependencies, unorderedClaims } = this;
        return new ALWorkLoop<ALInboundOrderedDelivery.Position>({
            timers: createDefaultBackgroundTimers(),
            workerId: input.workerId,
            port: workPort,
            queueEngine: dependencies.queueEngine,
            ownsQueueEngine: dependencies.ownsQueueEngine,
            clock: dependencies.workClock,
            pageSize: AL_INBOUND_WORK_PAGE_SIZE,
            // The rotation answers readiness: work the eligibility rules defer must not report as due.
            readNextReadyAtMs: (port, nowMs) => this.readNextReadyAtMs(port, nowMs),
            // A held row turns eligible without a commit of this lane -- a consumer registers, a snapshot
            // refreshes -- so every engine pass walks the rotation again: no answer stands.
            readinessMemoryMs: AL_WORK_PROBE_EVERY_ROUND,
            selectReady: (port, pageSize) => this.selectInboundWork(port, pageSize),
            claimSuccessor: {
                claim: (port, position) => {
                    this.conversationLook.noteDelivered(position);
                    return this.workSelector.claimOrderedSuccessor(port, position);
                },
                untilBatchAgeMs: AL_INBOUND_HAND_ON_BATCH_AGE_MS
            },
            batchObservations: dependencies.diagnostics?.acknowledgementCapture?.batchObservations,
            runClaim: (claim, batchStartedAtMs, defer) =>
                this.runInboundClaimNotingFailure(claim, batchStartedAtMs, defer),
            runClaimGroup: unorderedClaims === undefined
                ? undefined
                : (claims, batchStartedAtMs, defer) =>
                    this.runUnorderedClaimGroup(unorderedClaims, claims, batchStartedAtMs, defer),
            diagnostics: (event) => this.recordWorkDiagnostics(event),
            storageHealth: input.stores.storageHealth,
            durableOwnership: toALDurableWorkLaneOwnership(input.durableWorkOwnership, workType)
        });
    }

    private readNowMs(): number {
        return this.dependencies.clock.nowMs();
    }
}

/** The runtime's dependencies over this lane's own store pair and worker. */
function toALInboundLaneDependencies(input: ALInboundStoreLane.Input): ALInboundMessageRuntime.Dependencies {
    return {
        ...input.runtime,
        admissionStore: input.stores.admissionStore,
        workQueue: input.stores.workQueue,
        effectWorkerId: input.workerId
    };
}

/** The lane claims only its carrier's rows of its own store pair. */
function createALInboundLaneWorkPort(dependencies: ALInboundMessageRuntime.Dependencies): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue: dependencies.workQueue,
        workTypes: new Set([toALInboundWorkType(dependencies.admissionStore.namespace, dependencies.carrier)]),
        leaseMs: AL_INBOUND_WORK_LEASE_MS,
        nowMs: () => dependencies.workClock.nowMs(),
        random: dependencies.random,
        // The rotation's probe has no lease clamp: a limited sweep would run empty batches until it reopened.
        leaseRecovery: { kind: 'every-batch' }
    });
}

function createALInboundLaneControlAdmission(
    dependencies: ALInboundMessageRuntime.Dependencies,
    workPort: ALWorkQueuePort
): ALInboundControlAdmission {
    return new ALInboundControlAdmission({
        admissionStore: dependencies.admissionStore,
        port: workPort,
        clock: dependencies.clock,
        newControlId: dependencies.effectPreparation.newControlId,
        retention: dependencies.admissionStore.retention,
        receiptProofs: dependencies.receiptProofs,
        diagnostics: dependencies.diagnostics,
        planRetriedCopyNextHops: resolveALInboundRetriedCopyNextHops(dependencies),
        readGapNackParent: dependencies.readGapNackParent,
        readUpstreamPeerId: dependencies.readUpstreamPeerId,
        readGapNackRelayHops: dependencies.readGapNackRelayHops,
        isLayoutChildPeer: dependencies.isLayoutChildPeer
    });
}

function isALInboundRetryDueAfter(entry: ResourceEntry, nowMs: number): boolean {
    return entry.status === EntityStatus.RETRY && resolveALWorkEntryDueAtMs(entry) > nowMs;
}

function toALInboundRetryDueAt(entry: ResourceEntry, nowMs: number): ResourceEntry {
    return {
        ...entry,
        dequeueAudit: { ...entry.dequeueAudit, nextTs: Temporal.Instant.fromEpochMilliseconds(nowMs) }
    };
}

function toALInboundReplayOutcome(
    outcome: ALInboundMessageAdmission.ReplayOutcome,
    nowMs: number
): ALWorkOutcome {
    if (typeof outcome === 'string') {
        return { status: outcome };
    }
    return outcome.kind === 'not-ready'
        ? { status: 'not-ready', readyAtMs: nowMs + outcome.retryAfterMs }
        : { status: 'non-retryable' };
}
