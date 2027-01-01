import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan, ALStoreDurability } from '../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toALFirstSentMessage } from '../../al-contracts/narrow-resend/al-narrow-resend.ts';
import { toALMessageTraceOrNull } from '../../al-contracts/trace/to-al-message-trace.ts';
import { NonRetryableException } from '../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type { ALInboundAdmissionStore } from './al-inbound-admission-store.ts';
import type { ALInboundMessageReference } from './al-inbound-canonical-message.ts';
import { resolveALInboundUndeliveredDisposition, shouldRetryALInboundDelivery } from './al-inbound-effect-intent.ts';
import { toALInboundDispatchEntry } from './al-inbound-message-deadline.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';
import {
    AL_INBOUND_COMPLETED_OFF_TRACK,
    ALInboundOrderedDelivery,
    isALInboundCompletion,
    toALInboundCompleted,
    toALInboundUndelivered
} from './al-inbound-ordered-delivery.ts';
import {
    AL_INBOUND_LOCAL_DELIVERY_PLANNING,
    computeALInboundBufferedReleasePlanningObservations,
    computeALInboundStoredPlanningObservations,
    toALInboundStoredCopyPlanning,
    type ALInboundStoredCopyPlanning
} from './al-inbound-planner-snapshot.ts';
import {
    recordALInboundDiagnostic,
    recordALInboundQueueTiming,
    toALInboundClaimIdentity,
    type ALInboundDispatchDisposition
} from './al-inbound-runtime-diagnostics.ts';
import { isAuthorizedStoredWsClientDelivery, toALDeliveryCarrier } from './al-inbound-source-validation.ts';
import type { ALPersistedInboundEffect } from './al-inbound-work-entry.ts';
import { forwardALInboundAdmittedMessage } from './lane/forward-al-inbound-admitted-message.ts';
import type { ALSessionAppHandOvers } from './session-conversation/al-session-app-hand-overs.ts';
import { ALSessionDeliveryEnds } from './session-conversation/al-session-delivery-ends.ts';
import type {
    ALSessionDeliveryEnd,
    ALSessionDeliveryStage
} from './session-conversation/resolve-al-session-delivery-end.ts';

/** The stored surface one eligibility read decided on, so the delivery that follows reads none of it again. */
export interface ALInboundDeliveryObservation {
    readonly msg: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly plan: ALMessageHandlingPlan;
}

/** The claim the work loop holds for a delivery: whether it took over a lapsed claim, and when its lease ends. */
export interface ALInboundHeldClaim {
    readonly recovered: boolean;
    /**
     * When the claim's lease ends: as the work loop last renewed it while it holds the claim, and never before its first
     * lease ends. A claim the store refused to renew keeps that first lease (D1117, ruling 10).
     */
    getLeaseUntilMs(): number;
}

/** The claim a delivery runs under, and when it was read. */
interface ALInboundAdmittedClaim extends ALInboundHeldClaim {
    readonly nowMs: number;
}

/** One local delivery as its dispatch runs: the stored surface, its row, the app's entry, and the claim. */
interface ALInboundAdmittedDispatch {
    readonly observed: ALInboundDeliveryObservation;
    readonly effect: ALPersistedInboundEffect;
    readonly entry: ResourceEntry;
    readonly claim: ALInboundAdmittedClaim;
}

export interface ALInboundDeliveryReadiness {
    readonly ready: boolean;
    /**
     * What the read observed, for the delivery that follows it. A row the read defers is never
     * delivered and so carries nothing, and neither does one whose eligibility the read settled
     * without a stored surface of its own.
     */
    readonly observed: ALInboundDeliveryObservation | undefined;
}

/** Why a row of a kind that never runs in delivery is refused when a claim hands it to delivery. */
const AL_INBOUND_NOT_DELIVERED_REASONS: Readonly<
    Record<'admit-message' | 'admit-control' | 'send-control' | 'renew-gap', string>
> = {
    'admit-message': 'Pending admission must run before admitted delivery',
    'admit-control': 'Pending control admission must run before admitted delivery',
    'send-control': 'A control send runs in the control round of its batch, not in delivery',
    'renew-gap': 'A gap renewal runs in its lane, not in delivery'
};

/** The rows whose dispatch decisions are recorded: those that hand a message to the app. */
const AL_INBOUND_DISPATCHING_KINDS: ReadonlySet<ALPersistedInboundEffect['payload']['kind']> = new Set([
    'dispatch-local',
    'release-buffered'
]);

const NOT_READY: ALInboundDeliveryReadiness = { ready: false, observed: undefined };
const READY_WITHOUT_OBSERVATION: ALInboundDeliveryReadiness = { ready: true, observed: undefined };

export namespace ALInboundAdmittedDelivery {
    export interface Dependencies extends
        Pick<
            ALInboundMessageRuntime.Dependencies,
            | 'admissionStore'
            | 'planIncomingMessage'
            | 'verifyPublicationProof'
            | 'dispatchInboxEntry'
            | 'canDispatchMessage'
            | 'forwardMessage'
            | 'forwardRetriedCopy'
            | 'clock'
            | 'workClock'
            | 'effectPreparation'
            | 'readGapNackRelayHops'
            | 'onResyncRequired'
            | 'receiptProofs'
            | 'diagnostics'
            | 'effectWorkerId'
            | 'orderingObserver'
        > {
        readonly lane: ALStoreDurability;
        readonly appHandOvers: ALSessionAppHandOvers;
        readonly conversationLook:
            & ALInboundOrderedDelivery.Dependencies['conversationLook']
            & ALSessionDeliveryEnds.Dependencies['conversationLook'];
    }
}

export class ALInboundAdmittedDelivery {
    private readonly dependencies: ALInboundAdmittedDelivery.Dependencies;
    private readonly admissionStore: ALInboundAdmissionStore;
    private readonly shutdown = new AbortController();
    private readonly orderedDelivery: ALInboundOrderedDelivery;
    private readonly sessionEnds: ALSessionDeliveryEnds;

    constructor(dependencies: ALInboundAdmittedDelivery.Dependencies) {
        this.dependencies = dependencies;
        this.admissionStore = dependencies.admissionStore;
        this.orderedDelivery = new ALInboundOrderedDelivery({
            admissionStore: dependencies.admissionStore,
            planIncomingMessage: dependencies.planIncomingMessage,
            verifyPublicationProof: dependencies.verifyPublicationProof,
            clock: dependencies.clock,
            effectPreparation: dependencies.effectPreparation,
            readGapNackRelayHops: dependencies.readGapNackRelayHops,
            onResyncRequired: dependencies.onResyncRequired,
            receiptProofs: dependencies.receiptProofs,
            diagnostics: dependencies.diagnostics,
            orderingObserver: dependencies.orderingObserver,
            signal: this.shutdown.signal,
            conversationLook: dependencies.conversationLook,
            appHandOvers: dependencies.appHandOvers
        });
        this.sessionEnds = new ALSessionDeliveryEnds(dependencies);
    }

    dispose(): void {
        this.shutdown.abort();
    }

    async readReadiness(effect: ALPersistedInboundEffect, nowMs: number): Promise<ALInboundDeliveryReadiness> {
        if (this.shutdown.signal.aborted) {
            return NOT_READY;
        }
        const payload = effect.payload;
        switch (payload.kind) {
            case 'send-control':
            case 'admit-message':
            case 'admit-control':
            case 'renew-gap':
                return READY_WITHOUT_OBSERVATION;
            case 'release-buffered':
                return await this.readBufferedReleaseReadiness(payload.trackKey, payload.seq, nowMs);
        }
        const observed = await this.readStoredDeliveryObservation(
            payload.message,
            nowMs,
            toALInboundStoredCopyPlanning(payload)
        );
        if (shouldRetryALInboundDelivery(observed.plan)) {
            return NOT_READY;
        }
        if (payload.kind === 'forward-message' || await this.isLocalDeliveryReady(observed.msg, observed.plan)) {
            return { ready: true, observed };
        }
        return NOT_READY;
    }

    /** A release reads its own buffered surface at delivery, so its eligibility carries nothing forward. */
    private async readBufferedReleaseReadiness(
        trackKey: string,
        seq: number,
        nowMs: number
    ): Promise<ALInboundDeliveryReadiness> {
        const read = await this.admissionStore.readBufferedRelease({ trackKey, seq, nowMs });
        if (read === undefined) {
            return READY_WITHOUT_OBSERVATION;
        }
        if (!isAuthorizedStoredWsClientDelivery(read.snapshot.msg, read.source)) {
            return READY_WITHOUT_OBSERVATION;
        }
        await this.dependencies.verifyPublicationProof?.(read.snapshot.msg);
        const plan = this.dependencies.planIncomingMessage(
            read.snapshot.msg,
            read.source,
            computeALInboundBufferedReleasePlanningObservations(read)
        );
        return {
            ready: !shouldRetryALInboundDelivery(plan) && await this.isLocalDeliveryReady(read.snapshot.msg, plan),
            observed: undefined
        };
    }

    /**
     * The surface a dispatch or a forward decides on: the one retained message and the stored
     * planning state it is planned against, from one read session. A missing retained copy is
     * storage corruption, not a retry. A retried copy is planned against the peer that sent it,
     * which a re-parented relay row names in place of the first arrival (R-S2c-ii-12).
     */
    private async readStoredDeliveryObservation(
        reference: ALInboundMessageReference,
        nowMs: number,
        planning: ALInboundStoredCopyPlanning
    ): Promise<ALInboundDeliveryObservation> {
        const read = await this.admissionStore.readDeliverySurface(reference, nowMs);
        if (read === undefined) {
            throw new ALAdmissionCorruptionError(
                JSON.stringify(reference),
                new TypeError('Inbound message owner row is missing')
            );
        }
        if (!isAuthorizedStoredWsClientDelivery(read.msg, read.source)) {
            throw new NonRetryableException('Stored WS client scope does not authorize delivery');
        }
        const source = planning.retriedFromPeerId === undefined || read.source.kind === 'trusted-server'
            ? read.source
            : { ...read.source, peerId: planning.retriedFromPeerId };
        await this.dependencies.verifyPublicationProof?.(read.msg);
        return {
            msg: read.msg,
            source,
            plan: this.dependencies.planIncomingMessage(
                read.msg,
                source,
                computeALInboundStoredPlanningObservations(read, planning.copy)
            )
        };
    }

    private async isLocalDeliveryReady(msg: ALMessage, plan: ALMessageHandlingPlan): Promise<boolean> {
        const readiness = await this.orderedDelivery.readiness(msg);
        if (readiness.kind === 'waiting') {
            return false;
        }
        return readiness.kind !== 'ready' || plan.dropReason !== undefined || !plan.localDelivery.enabled ||
            this.dependencies.canDispatchMessage?.(msg) !== false;
    }

    /**
     * `observed` is the eligibility read's own surface for this row. What that read decided stands as
     * of the page it was taken from; only the two things that must be decided later than it are
     * decided again -- every expiry, against a fresh clock reading, and an ordered message's
     * predecessor, which can land after the page was read. A claim carrying no observation reads the
     * surface for itself, and the plan's retry intent is gated below for it, where the eligibility
     * read would have gated a carried one.
     */
    async deliver(
        effect: ALPersistedInboundEffect,
        observed: ALInboundDeliveryObservation | undefined,
        claim: ALInboundHeldClaim
    ): Promise<ALInboundOrderedDelivery.Completion> {
        if (this.shutdown.signal.aborted) {
            this.recordDispatchDecision(effect, observed?.msg, 'shutdown');
            return 'retry';
        }
        const nowMs = this.dependencies.clock.nowMs();
        recordALInboundQueueTiming(this.dependencies.diagnostics, {
            effect,
            msg: observed?.msg,
            stage: 'dequeued',
            clock: this.dependencies.clock,
            nowMs
        });
        if (effect.expireAtTimestamp <= nowMs) {
            this.recordDispatchDecision(effect, observed?.msg, 'expired');
            throw new NonRetryableException('Inbound work expired before delivery');
        }
        return await this.deliverClaimed(effect, observed, { ...claim, nowMs });
    }

    private async deliverClaimed(
        effect: ALPersistedInboundEffect,
        observed: ALInboundDeliveryObservation | undefined,
        claim: ALInboundAdmittedClaim
    ): Promise<ALInboundOrderedDelivery.Completion> {
        const { nowMs } = claim;
        switch (effect.payload.kind) {
            case 'admit-message':
            case 'admit-control':
            case 'send-control':
            case 'renew-gap':
                throw new NonRetryableException(AL_INBOUND_NOT_DELIVERED_REASONS[effect.payload.kind]);
            case 'dispatch-local':
                return await this.dispatchAdmittedMessage(
                    observed ?? await this.readStoredDeliveryObservation(
                        effect.payload.message,
                        nowMs,
                        AL_INBOUND_LOCAL_DELIVERY_PLANNING
                    ),
                    effect,
                    claim
                );
            case 'forward-message':
                return await forwardALInboundAdmittedMessage({ ...this.dependencies, signal: this.shutdown.signal }, {
                    observed: observed ?? await this.readStoredDeliveryObservation(
                        effect.payload.message,
                        nowMs,
                        toALInboundStoredCopyPlanning(effect.payload)
                    ),
                    fromPeerId: effect.payload.fromPeerId,
                    retryPeerIds: effect.payload.retryPeerIds,
                    attemptIdentity: effect.effectId,
                    expireAtTimestamp: effect.expireAtTimestamp
                });
            case 'release-buffered':
                return await this.releaseBufferedMessage(
                    {
                        trackKey: effect.payload.trackKey,
                        seq: effect.payload.seq,
                        effectId: effect.effectId,
                        claim: { deliverableUntilMs: effect.deliverableUntilMs, recovered: claim.recovered }
                    },
                    effect,
                    claim
                );
        }
    }

    /** A release commits its own ordering progress first; the message it frees reaches the page after. */
    private async releaseBufferedMessage(
        input: ALInboundOrderedDelivery.ReleaseInput,
        effect: ALPersistedInboundEffect,
        claim: ALInboundAdmittedClaim
    ): Promise<ALInboundOrderedDelivery.Completion> {
        const release = await this.orderedDelivery.release(input);
        if (isALInboundCompletion(release)) {
            return release;
        }
        if (release.kind === 'undelivered') {
            this.recordDispatchDecision(effect, release.msg, release.disposition);
            return release.completion;
        }
        if (this.shutdown.signal.aborted) {
            return 'retry';
        }
        return await this.dispatchAdmittedMessage(
            await this.readStoredDeliveryObservation(
                release.message,
                this.dependencies.clock.nowMs(),
                AL_INBOUND_LOCAL_DELIVERY_PLANNING
            ),
            effect,
            claim
        );
    }

    private async dispatchAdmittedMessage(
        observed: ALInboundDeliveryObservation,
        effect: ALPersistedInboundEffect,
        claim: ALInboundAdmittedClaim
    ): Promise<ALInboundOrderedDelivery.Completion> {
        const { msg, plan, source } = observed;
        if (this.shutdown.signal.aborted) {
            this.recordDispatchDecision(effect, observed.msg, 'shutdown');
            return 'retry';
        }
        if (shouldRetryALInboundDelivery(plan)) {
            this.recordDispatchDecision(effect, observed.msg, 'plan-retry');
            return 'retry';
        }
        const entry = toALInboundDispatchEntry(
            this.dependencies.effectPreparation.createInboxEntry(toALFirstSentMessage(msg)),
            toALFirstSentMessage(msg),
            effect.deliverableUntilMs
        );
        if (this.resolveEnd({ observed, effect, claim }, 'claimed') === undefined) {
            this.requireDispatchTime(entry.audit.expiryTs.epochMilliseconds, effect, observed);
        }
        return await this.dispatchInOrder({ observed, effect, entry, claim });
    }

    private async dispatchInOrder(dispatch: ALInboundAdmittedDispatch): Promise<ALInboundOrderedDelivery.Completion> {
        const { observed, effect, entry } = dispatch;
        const { msg, plan, source } = observed;
        const ordered = await this.readOrderedDispatchOutcome(msg);
        if (ordered.kind !== 'dispatch') {
            this.recordDispatchDecision(
                effect,
                observed.msg,
                ordered.completion === 'retry' ? 'ordering-retry' : 'ordering-completed'
            );
            return ordered.completion;
        }
        const endedBefore = this.resolveEnd(dispatch, 'claimed');
        if (endedBefore !== undefined) {
            this.recordDispatchDecision(effect, msg, 'expired');
            return await this.completeEnded(observed, endedBefore, ordered.readyThrough);
        }
        const undelivered = resolveALInboundUndeliveredDisposition(plan);
        if (undelivered) {
            this.recordDispatchDecision(effect, observed.msg, undelivered);
            return await this.completeDispatch(
                msg,
                toALInboundUndelivered(plan, toALDeliveryCarrier(source)),
                ordered.readyThrough
            );
        }
        if (this.shutdown.signal.aborted || this.dependencies.canDispatchMessage?.(msg) === false) {
            this.recordDispatchDecision(
                effect,
                observed.msg,
                this.shutdown.signal.aborted ? 'shutdown' : 'consumer-unavailable'
            );
            return 'retry';
        }
        try {
            return this.sessionEnds.noteAnswered(msg, await this.handOver(dispatch, ordered.readyThrough));
        }
        catch (error) {
            this.sessionEnds.noteAnswered(msg, 'retry');
            throw error;
        }
    }

    /** Hands the copy to the app's handler, and completes it as the handler answered. */
    private async handOver(
        dispatch: ALInboundAdmittedDispatch,
        readyThrough: number | undefined
    ): Promise<ALInboundOrderedDelivery.Completion> {
        const { observed, effect, entry } = dispatch;
        let stage: 'returned' | 'retry';
        try {
            // Awaited with no further turn, so the WS server reaches the store as soon after the return as it did.
            stage = this.noteHandled(
                dispatch,
                await this.dependencies.dispatchInboxEntry(entry, observed.plan, observed.source)
            );
        }
        catch (error) {
            this.recordDispatchDecision(effect, observed.msg, 'port-threw');
            const endedAfterFailure = this.resolveEnd(dispatch, 'failed');
            if (endedAfterFailure === undefined) {
                throw error;
            }
            return await this.completeEnded(observed, endedAfterFailure, readyThrough);
        }
        const endedAfter = this.resolveEnd(dispatch, stage);
        if (endedAfter !== undefined) {
            return await this.completeEnded(observed, endedAfter, readyThrough);
        }
        return stage === 'retry' ? 'retry' : await this.completeDispatch(observed.msg, 'delivered', readyThrough);
    }

    /** Notes how the app's handler answered a copy it was handed: returned, or asked for it again. */
    private noteHandled(
        dispatch: ALInboundAdmittedDispatch,
        dispatched: void | 'completed' | 'retry'
    ): 'returned' | 'retry' {
        const stage = dispatched === 'retry' ? 'retry' : 'returned';
        this.recordDispatchDecision(dispatch.effect, dispatch.observed.msg, `port-${stage}`);
        return stage;
    }

    private resolveEnd(
        { observed, effect, claim }: Pick<ALInboundAdmittedDispatch, 'observed' | 'effect' | 'claim'>,
        stage: ALSessionDeliveryStage
    ): ALSessionDeliveryEnd | undefined {
        return this.sessionEnds.resolveEnd({
            ...observed,
            effect,
            recovered: claim.recovered,
            leaseUntilMs: claim.getLeaseUntilMs()
        }, stage);
    }

    private async completeEnded(
        observed: ALInboundDeliveryObservation,
        ended: ALSessionDeliveryEnd,
        readyThrough: number | undefined
    ): Promise<ALInboundOrderedDelivery.Completion> {
        return await this.completeDispatch(
            observed.msg,
            { ended, carrier: toALDeliveryCarrier(observed.source) },
            readyThrough
        );
    }

    /** A message on no ordering track completes with no position; one on a track at the progress it was ready at. */
    private async completeDispatch(
        msg: ALMessage,
        outcome: ALInboundOrderedDelivery.Outcome,
        readyThrough: number | undefined
    ): Promise<ALInboundOrderedDelivery.Completion> {
        return readyThrough === undefined
            ? AL_INBOUND_COMPLETED_OFF_TRACK
            : await this.orderedDelivery.complete(msg, outcome, readyThrough);
    }

    private requireDispatchTime(
        expiresAtMs: number,
        effect: ALPersistedInboundEffect,
        observed: ALInboundDeliveryObservation
    ): void {
        if (expiresAtMs <= this.dependencies.clock.nowMs()) {
            this.recordDispatchDecision(effect, observed.msg, 'expired');
            throw new NonRetryableException('Inbound message expired before delivery');
        }
    }

    private recordDispatchDecision(
        effect: ALPersistedInboundEffect,
        msg: ALMessage | undefined,
        disposition: ALInboundDispatchDisposition
    ): void {
        if (!AL_INBOUND_DISPATCHING_KINDS.has(effect.payload.kind)) {
            return;
        }
        recordALInboundQueueTiming(this.dependencies.diagnostics, {
            effect,
            msg,
            stage: disposition,
            clock: this.dependencies.clock,
            nowMs: undefined
        });
        recordALInboundDiagnostic(this.dependencies.diagnostics, {
            kind: 'dispatch-decision',
            lane: this.dependencies.lane,
            workerId: this.dependencies.effectWorkerId,
            effectId: effect.effectId,
            msgId: msg?.id.msgId ?? toALInboundClaimIdentity(effect.payload).msgId,
            typeId: msg?.payload.typeId ?? null,
            carrier: effect.carrier,
            attempts: effect.attempts,
            atEpochMs: this.dependencies.workClock.nowMs(),
            disposition,
            ...toALMessageTraceOrNull(msg)
        });
    }

    /**
     * The one decision an eligibility read cannot hand forward: a predecessor can land between that
     * read and the claim, so an ordered message asks the track again at the moment it would dispatch.
     */
    private async readOrderedDispatchOutcome(msg: ALMessage): Promise<ALInboundOrderedDispatchOutcome> {
        const readiness = await this.orderedDelivery.readiness(msg);
        switch (readiness.kind) {
            case 'waiting':
                return { kind: 'settled', completion: 'retry' };
            case 'completed':
                return {
                    kind: 'settled',
                    completion: toALInboundCompleted(toALOrderingTrackKey(msg), readiness.completedThrough)
                };
            case 'resync-required':
                return {
                    kind: 'settled',
                    completion: await this.orderedDelivery.reject(msg, readiness.completedThrough)
                };
            case 'unfinished':
                return {
                    kind: 'settled',
                    completion: await this.orderedDelivery.tellUnfinished(readiness)
                };
            case 'ready':
                return { kind: 'dispatch', readyThrough: readiness.readyThrough };
        }
    }
}

/** Whether an ordered message may be handed over now, at the progress its readiness decided at, or how its claim ends. */
type ALInboundOrderedDispatchOutcome =
    | Readonly<{ kind: 'dispatch'; readyThrough: number | undefined; }>
    | Readonly<{ kind: 'settled'; completion: ALInboundOrderedDelivery.Completion; }>;
