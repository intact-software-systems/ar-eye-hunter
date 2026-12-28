import { decodeALAcks } from '../../al-contracts/al-ack-bundle.ts';
import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_BUNDLE_TYPE_ID, AL_CONTROL_ACK_TYPE_ID } from '../../al-contracts/al-control-type-ids.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { parseALControlMessage } from '../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import type { ALStoreDurability } from '../../al-contracts/al-policy.ts';
import {
    toALMessageTrace,
    toALMessageTraceOrNull,
    type ALMessageTrace,
    type ALMessageTraceOrNull
} from '../../al-contracts/trace/to-al-message-trace.ts';
import type { GroupRef } from '../../api/group-types.ts';
import type { Either } from '../../resilience/Either.ts';
import type { ALWorkOutcome } from '../work/al-work-queue-port.ts';
import type { ALInboundDurableEffect } from './al-inbound-admission-store.ts';
import { toALInboundLocalDeliveryEffectId } from './al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';
import type { ALPersistedInboundEffect } from './al-inbound-work-entry.ts';
import type { ALInboundAcknowledgementEvidence } from './control/al-inbound-acknowledgement-evidence.ts';
import type { ALInboundOrderingSkip } from './session-conversation/al-inbound-ordering-skip.ts';

/**
 * Where ingress stopped. Pending admission can retain replay work; an origin ACK bypasses inbound
 * storage and still reaches the outbound owner. This verdict alone does not prove delivery or its absence.
 */
export type ALInboundAdmissionOutcome =
    | 'committed'
    | 'not-handled'
    | 'rejected'
    | 'unauthorized'
    | 'pending';

export type ALInboundDispatchDisposition =
    | 'shutdown'
    | 'expired'
    | 'plan-retry'
    | 'plan-dropped'
    | 'local-disabled'
    | 'ordering-completed'
    | 'ordering-retry'
    | 'consumer-unavailable'
    | 'port-returned'
    | 'port-retry'
    | 'port-threw';

/** The trace pair is null when the decision came before the stored message was read: a shutdown or an expired row. */
export type ALInboundDispatchDecision =
    & Readonly<{
        kind: 'dispatch-decision';
        lane: ALStoreDurability;
        workerId: string;
        effectId: string;
        msgId: string | null;
        typeId: string | null;
        carrier: ALDeliveryCarrier;
        attempts: number;
        atEpochMs: number;
        disposition: ALInboundDispatchDisposition;
    }>
    & ALMessageTraceOrNull;

/** One concrete WS selection; exact callback settlement is not a native application receipt. */
export interface ALInboundConsumerInvocation extends ALMessageTrace {
    readonly kind: 'consumer-invocation';
    readonly msgId: string;
    readonly typeId: string;
    readonly carrier: 'ws';
    readonly selection: 'exact-type' | 'absent';
    readonly outcome: 'returned' | 'retry' | 'threw' | 'not-invoked';
    readonly beganAtMs: number;
    readonly settledAtMs: number;
}

/**
 * Registered AL callback/admission facts, after earlier receive processing; never native arrival time. The trace
 * and correlation are the ACK's own, which names the trace of the message it acknowledges.
 */
export type ALInboundRtcAckIngress =
    & Readonly<{
        kind: 'rtc-ack-ingress';
        controlMsgId: string;
        controlSenderId: string;
        fromPeerId: string;
        toPeerId: string;
        carrier: 'rtc';
        observedAtEpochMs: number;
    }>
    & (
        | Readonly<{ stage: 'callback-entered'; }>
        | Readonly<{ stage: 'admission-threw'; pass: 'initial' | 'after-authority-refresh'; }>
        | Readonly<{
            stage: 'admission-returned';
            pass: 'initial' | 'after-authority-refresh';
            outcome: 'accepted';
            acceptance: ALInboundMessageRuntime.Acceptance['kind'];
        }>
        | Readonly<{
            stage: 'admission-returned';
            pass: 'initial' | 'after-authority-refresh';
            outcome: 'rejected';
            rejection: ALMessageRejection['code'];
        }>
    )
    & ALMessageTrace;

export interface ALInboundQueueTiming {
    readonly kind: 'queue-timing';
    readonly effectId: string;
    readonly stage: 'queued' | 'dequeued' | ALInboundDispatchDisposition;
    readonly traceId: string;
    readonly senderId: string;
    readonly msgId: string;
    /** Time since the current attempt became due. Zero for admission. */
    readonly queueAgeMs: number;
    /** When the copy may last be handed on: its lifetime, though a session keeps its row one claim longer. */
    readonly expiresAtMs: number;
}

interface ALInboundQueueObservation {
    readonly effect: ALPersistedInboundEffect;
    readonly msg: ALMessage | undefined;
    readonly stage: ALInboundDispatchDisposition | 'dequeued';
    readonly clock: { readonly nowMs: () => number; };
    readonly nowMs: number | undefined;
}

export function recordALInboundQueueTiming(
    sink: ALInboundRuntimeDiagnosticsSink | undefined,
    input: ALInboundQueueObservation
): void {
    const { effect, msg, stage } = input;
    if (
        !msg || sink?.queueTimingTypeId !== msg.payload.typeId || effect.payload.kind !== 'dispatch-local' ||
        stage === 'port-returned'
    ) {
        return;
    }
    const { senderId, msgId, traceId } = msg.id;
    recordALInboundDiagnostic(sink, {
        kind: 'queue-timing',
        effectId: effect.effectId,
        stage,
        senderId,
        msgId,
        traceId,
        queueAgeMs: Math.max(0, (input.nowMs ?? input.clock.nowMs()) - effect.retryAtMs),
        expiresAtMs: effect.deliverableUntilMs
    });
}

export type ALInboundRuntimeDiagnosticsEvent =
    | ALInboundQueueTiming
    | ALInboundDispatchDecision
    | ALInboundConsumerInvocation
    | ALInboundRtcAckIngress
    | ALInboundAcknowledgementEvidence.Association
    | ALInboundAcknowledgementEvidence.Handoff
    | (
        & Readonly<{
            kind: 'admission-outcome';
            workerId: string;
            /** Original message identifier for this admission observation. */
            msgId: string;
            typeId: string;
            /** The carrier the message arrived on. */
            carrier: ALDeliveryCarrier;
            outcome: ALInboundAdmissionOutcome;
            /** The plan's drop reason, the rejection's code, or the acceptance kind that carries neither. */
            reason: string;
            /**
             * The hop the message arrived from: the RTC peer, the WS client of the connection, or, for a message the
             * trusted server delivers, its sender. Null on a retained control's replay, whose row keeps only the
             * carrier it arrived on.
             */
            fromPeerId: string | null;
        }>
        & ALMessageTrace
    )
    | (
        & Readonly<{
            /** A counted recipient's ACK or NACK whose signature failed, so its commit left it out. */
            kind: 'receipt-sign';
            /** The control's own identifier. */
            msgId: string;
            typeId: string;
            /** The message the control is about. */
            targetMsgId: string;
            reason: string;
        }>
        & ALMessageTrace
    )
    | (
        & Readonly<{
            /**
             * A recipient's position event on a recorded track: entry, omission, witness, or a copy below it. The
             * admission emits it after its commit, so a replayed pending admission reports its position too.
             */
            kind: 'ordering-position';
            workerId: string;
            trackKey: string;
            seq: number;
            /** The prior sequence the copy's record named for this recipient; null when the copy carried no record. */
            priorSeq: number | null;
            status: 'entered' | 'omitted' | 'witnessed' | 'before-entry';
            carrier: ALDeliveryCarrier;
        }>
        & ALMessageTrace
    )
    | Readonly<{
        /** A value that never decoded as an AL envelope, so it has no message identity, only its source. */
        kind: 'undecoded-rejection';
        carrier: ALDeliveryCarrier;
        fromPeerId: string;
        rejection: ALMessageRejection['code'];
    }>
    | (
        & Readonly<{
            /**
             * A reply no open slot admitted: already replied, timed out, or unobserved (no retained request, or it came
             * over RTC).
             */
            kind: 'reply-late';
            msgId: string;
            replyToMsgId: string;
            typeId: string;
            senderId: string;
            carrier: ALDeliveryCarrier;
            cause: 'replied' | 'timed-out' | 'unobserved';
        }>
        & ALMessageTrace
    )
    | (
        & Readonly<{
            /** A reply whose sender is not the peer the request addressed, so the registry refused it. */
            kind: 'reply-wrong-responder';
            msgId: string;
            replyToMsgId: string;
            typeId: string;
            senderId: string;
            carrier: ALDeliveryCarrier;
            expectedSenderId: string;
        }>
        & ALMessageTrace
    )
    | (
        & Readonly<{
            /**
             * An admitted arrival on a channel its receiver declared edge-ordered that was not handed over at once.
             * `held`, an earlier position of its stream is still missing, so it waits its turn. The others are
             * dropped: `unwrapped`, it carried no valid stamp, so its sender's channel was not declared edge-ordered,
             * or it named no room; `late`, its stream had already passed its position; `duplicate`, its position was
             * already held; `expired`, it arrived past its own deadline. The stream and position are null for
             * `unwrapped`.
             */
            kind: 'edge-order-arrival';
            msgId: string;
            typeId: string;
            senderId: string;
            carrier: ALDeliveryCarrier;
            outcome: 'held' | 'unwrapped' | 'late' | 'duplicate' | 'expired';
            stream: string | null;
            position: number | null;
        }>
        & ALMessageTrace
    )
    | Readonly<{
        /**
         * Positions of one sender's edge-ordered stream, both ends included, that its receiver did not hand over.
         * The reason is the receiver's: the sender ended the send, it can no longer arrive, or a bound was reached.
         */
        kind: 'edge-order-gap';
        topicId: string;
        typeId: string;
        senderId: string;
        roomRef: GroupRef;
        stream: string;
        fromPosition: number;
        toPosition: number;
        reason: string;
    }>
    | Readonly<{
        /** Held edge-ordered messages given up because their connect went away: the order lives in memory only. */
        kind: 'edge-order-held-dropped';
        count: number;
    }>
    | Readonly<{
        kind: 'effect-drain';
        /** The store pair of the lane that states it; only the IndexedDB lane's timings describe the runner. */
        lane: ALStoreDurability;
        workerId: string;
        durationMs: number;
        claimedCount: number;
        completedCount: number;
        rescheduledCount: number;
        rejectedCount: number;
        /** The batch's own page read and its eligibility reads; near zero when the probe below already held the page. */
        selectionDurationMs: number;
        /** The port's reservation of the rows that read cleared. */
        claimDurationMs: number;
        /** Every claim's own work, summed; individual `claim-settled` records may be absent. */
        runDurationMs: number;
        /** Every release this batch wrote, summed. */
        releaseDurationMs: number;
        /** How long the earliest claimed row had been due when the batch started. */
        queueWaitMs: number;
        /**
         * When the batch's run loop started, after its selection and reservation: every claim's
         * `batchStartedAtMs`. `durationMs` and `queueWaitMs` run from the batch's own earlier start.
         */
        startedAtMs: number;
        /**
         * The batch's run order, an id once per run: a claim run again in its batch (D1146) is in it again. An id
         * joins to `claim-settled.effectId` when that run returns a reportable outcome and guarded diagnostic
         * projection/publication succeeds. An absent settlement event establishes no claim outcome.
         */
        claimedEffectIds: readonly string[];
        /** Due rows this batch's page saw and did not run, oldest first. */
        deferred: readonly ALInboundDeferredEffect[];
        /**
         * The deliveries the batch ran because the same track's previous delivery completed earlier in it (D190,
         * D785): counted in `claimedCount`, named in `claimedEffectIds`, and never listed in `deferred`.
         */
        promoted: number;
    }>
    | (
        & Readonly<{
            kind: 'claim-settled';
            /** The store pair of the lane that states it; only the IndexedDB lane's timings describe the runner. */
            lane: ALStoreDurability;
            workerId: string;
            effectId: string;
            /** The claimed message. Null for `release-buffered`, which names a track and a sequence and no message. */
            msgId: string | null;
            /** The message the effect acts on: the join key from an ACK back to the delivery it acknowledges. */
            subjectMsgId: string | null;
            /**
             * The claimed message's type. Null for `dispatch-local` and `forward-message`, whose effect
             * retains only a message reference, and for `release-buffered`, which retains neither.
             */
            typeId: string | null;
            payloadKind: ALInboundDurableEffect['kind'];
            /** What this claim's own work cost, from the decoded effect to the outcome it returned. */
            durationMs: number;
            /** Processing attempts the row has spent, this claim included. */
            attempts: number;
            outcome: ALWorkOutcome['status'];
            /** How long the row had been due when its batch's run loop started: `batchStartedAtMs − dueAtMs`. */
            queueWaitMs: number;
            dueAtMs: number;
            /** When the batch's run loop started, after its selection and reservation and before its first claim. */
            batchStartedAtMs: number;
            /** When this claim's own work began, so `startedAtMs − batchStartedAtMs` is its wait behind earlier claims. */
            startedAtMs: number;
        }>
        /**
         * The claimed message's trace and correlation. Null where `typeId` is: a reference or a buffered release
         * retains no envelope to read them from.
         */
        & ALMessageTraceOrNull
    )
    | Readonly<{
        /**
         * A session lane's look at one conversation (`look`) or its list of them (`list`) failed, and runs again after a
         * second; or the list left out one ordering row that does not decode (`listed-row`). Other conversations and the
         * lane's rows go on.
         */
        kind: 'session-look-failed';
        workerId: string;
        stage: 'look' | 'list' | 'listed-row';
        /** The conversation's track; null for a list that failed whole. */
        trackKey: string | null;
        error: string;
    }>
    | Readonly<{
        /** The app's skip listener threw. The skip counts as told, and nothing else stops. */
        kind: 'ordering-skip-listener-failed';
        workerId: string;
        skip: ALInboundOrderingSkip;
        error: string;
    }>
    | Readonly<{
        kind: 'rotation-alive';
        /** The store pair of the lane that states it; only the IndexedDB lane's timings describe the runner. */
        lane: ALStoreDurability;
        workerId: string;
        /**
         * Rotations that walked back to the head of NEW in this window. One event per
         * `AL_INBOUND_ROTATION_WINDOW_MS` window at most, the shortest jittered idle-ceiling gap: the first
         * rotation that completes that long after the window opened states it and opens the next.
         */
        rotationCount: number;
        /** The window's wall time, so a slowed rotation reads as a long gap, not an absence. */
        durationMs: number;
        /**
         * The slowest single rotation's own page reads, summed, each timed from before its read to its
         * settlement: time the engine spent between them is not in it, so one crawling scan is not averaged away.
         */
        longestRotationReadMs: number;
        /** How many of those rotations held back at least one due row. */
        deferredRotationCount: number;
        /** The due rows the latest such rotation held back, oldest first, at most one page of them. */
        latestDeferred: readonly ALInboundDeferredEffect[];
    }>;

export interface ALInboundDeferredEffect {
    readonly effectId: string;
    readonly dueAtMs: number;
}

export function toOldestFirstALInboundDeferredEffects(
    deferred: readonly ALInboundDeferredEffect[]
): readonly ALInboundDeferredEffect[] {
    return [...deferred].sort((left, right) => left.dueAtMs - right.dueAtMs);
}

export interface ALInboundRuntimeDiagnosticsSink {
    (event: ALInboundRuntimeDiagnosticsEvent): void;
    /** Opt-in local delivery timing for this payload type only. */
    readonly queueTimingTypeId?: string;
    readonly acknowledgementCapture?: ALInboundAcknowledgementEvidence.Capture;
}

/**
 * What a claimed effect says about the message it runs, for the join back to its
 * `admission-outcome` when both events are captured. Null is absence, not a name:
 * `payloadKind` says which effect withheld it.
 */
export interface ALInboundClaimIdentity {
    readonly msgId: string | null;
    readonly typeId: string | null;
    readonly subjectMsgId: string | null;
}

/**
 * A retained message answers with its own identity. A delivery effect holds only a reference, which
 * carries the id and not the type, and a buffered release names a track and a sequence rather than
 * any message at all. The subject is the message the effect acts on -- a control's is the message it
 * acknowledges, nacks or repairs, not its own envelope, and a gap renewal's is the arrival its request
 * names. Every kind is listed, so an eighth one has to decide what it reports.
 */
export function toALInboundClaimIdentity(payload: ALInboundDurableEffect): ALInboundClaimIdentity {
    switch (payload.kind) {
        case 'admit-message':
            return {
                msgId: payload.msg.id.msgId,
                typeId: payload.msg.payload.typeId,
                subjectMsgId: payload.msg.id.msgId
            };
        case 'admit-control':
        case 'send-control':
            return {
                msgId: payload.msg.id.msgId,
                typeId: payload.msg.payload.typeId,
                subjectMsgId: toALControlSubjectMsgId(payload.msg)
            };
        case 'dispatch-local':
        case 'forward-message':
            return { msgId: payload.message.msgId, typeId: null, subjectMsgId: payload.message.msgId };
        case 'release-buffered':
            return { msgId: null, typeId: null, subjectMsgId: null };
        case 'renew-gap':
            return { msgId: null, typeId: null, subjectMsgId: payload.message.msgId };
    }
}

/** Only a retained message or control keeps its envelope; a reference, a buffered release and a gap renewal keep no trace. */
export function toALInboundClaimTrace(payload: ALInboundDurableEffect): ALMessageTraceOrNull {
    switch (payload.kind) {
        case 'admit-message':
        case 'admit-control':
        case 'send-control':
            return toALMessageTrace(payload.msg);
        case 'dispatch-local':
        case 'forward-message':
        case 'release-buffered':
        case 'renew-gap':
            return toALMessageTraceOrNull(undefined);
    }
}

/** An ACK names the message it acknowledges; a NACK and a repair name the message they concern. */
function toALControlSubjectMsgId(msg: ALMessage): string | null {
    if (msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID) {
        return decodeALAcks(msg).right?.[0]?.ackedMsgId ?? null;
    }
    const control = parseALControlMessage(msg);
    if (control === undefined) {
        return null;
    }
    return control.type === 'ack' ? control.payload.ackedMsgId : control.payload.msgId;
}

interface ALInboundAdmissionDiagnostics {
    readonly outcome: ALInboundAdmissionOutcome;
    readonly reason: string;
}

/**
 * Projects the admission result for optional publication. An `unauthorized` drop writes nothing
 * and sends no NACK; its captured diagnostic can distinguish that refusal from pending delivery.
 * Diagnostic absence alone establishes neither outcome.
 */
function toALInboundAdmissionDiagnostics(
    admitted: Either<ALMessageRejection, ALInboundMessageRuntime.Admission>
): ALInboundAdmissionDiagnostics {
    return admitted.fold(toRejectionDiagnostics, toAcceptanceDiagnostics);
}

function toRejectionDiagnostics(rejection: ALMessageRejection): ALInboundAdmissionDiagnostics {
    return {
        outcome: rejection.code === 'unauthorized' ? 'unauthorized' : 'rejected',
        reason: rejection.code
    };
}

/** A room refusal drops `unauthorized`; a granted publication's refusal names its code after that head. */
function isUnauthorizedDropReason(reason: string): boolean {
    return reason === 'unauthorized' || reason.startsWith('unauthorized: ');
}

function toAcceptanceDiagnostics(
    acceptance: ALInboundMessageRuntime.Admission
): ALInboundAdmissionDiagnostics {
    switch (acceptance.kind) {
        case 'admitted':
            return { outcome: 'committed', reason: 'admitted' };
        case 'pending-admission':
            return { outcome: 'pending', reason: 'pending-admission' };
        case 'not-admitted':
            return {
                outcome: isUnauthorizedDropReason(acceptance.reason) ? 'unauthorized' : 'rejected',
                reason: acceptance.reason
            };
        case 'control':
            return acceptance.handled
                ? { outcome: 'committed', reason: 'control' }
                : { outcome: 'not-handled', reason: 'control' };
        case 'unpersisted-control':
            return { outcome: 'not-handled', reason: `storage-unavailable: ${acceptance.unavailable.cause}` };
        default:
            return { outcome: 'not-handled', reason: acceptance.kind };
    }
}

export interface ALInboundAdmissionOutcomeInput {
    /** The runtime's own worker id, which a replay on the volatile lane states too. */
    readonly workerId: string;
    readonly msg: ALMessage;
    /** The carrier the message arrived on; a replay states its retained first arrival's. */
    readonly carrier: ALDeliveryCarrier;
    readonly fromPeerId: string | null;
    readonly admitted: Either<ALMessageRejection, ALInboundMessageRuntime.Admission>;
}

/** One `admission-outcome` per verdict: an ingress states one, and so does each replay of a retained admission. */
export function recordALInboundAdmissionOutcome(
    sink: ALInboundRuntimeDiagnosticsSink | undefined,
    input: ALInboundAdmissionOutcomeInput
): void {
    try {
        if (
            sink?.queueTimingTypeId === input.msg.payload.typeId && input.admitted.right?.kind === 'admitted' &&
            input.msg.constraints?.expiresAtMs !== undefined
        ) {
            const { traceId, senderId, msgId } = input.msg.id;
            recordALInboundDiagnostic(sink, {
                kind: 'queue-timing',
                stage: 'queued',
                effectId: toALInboundLocalDeliveryEffectId(input.msg),
                traceId,
                senderId,
                msgId,
                queueAgeMs: 0,
                expiresAtMs: input.msg.constraints.expiresAtMs
            });
        }
        sink?.({
            kind: 'admission-outcome',
            workerId: input.workerId,
            msgId: input.msg.id.msgId,
            typeId: input.msg.payload.typeId,
            carrier: input.carrier,
            ...toALInboundAdmissionDiagnostics(input.admitted),
            fromPeerId: input.fromPeerId,
            ...toALMessageTrace(input.msg)
        });
    }
    catch { /* Optional diagnostics cannot change mandatory work. */ }
}

/** Diagnostics are supplemental: a failed sink must not change delivery or replace its original error. */
export function recordALInboundDiagnostic(
    sink: ALInboundRuntimeDiagnosticsSink | undefined,
    event: ALInboundRuntimeDiagnosticsEvent
): void {
    try {
        sink?.(event);
    }
    catch {
        // No second sink or arbitrary error text escapes this optional observation boundary.
    }
}

export namespace ALInboundRtcAckObservation {
    export interface Dependencies {
        readonly sessionId: string;
        readonly inboundDiagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly epochNow: () => number;
    }

    export interface Identity {
        readonly controlMsgId: string;
        readonly controlSenderId: string;
        readonly fromPeerId: string;
        readonly toPeerId: string;
    }

    /** The received ACK: the hop it crossed, and the trace and correlation every event of it ends with. */
    export interface Received {
        readonly identity: Identity;
        readonly trace: ALMessageTrace;
    }

    export interface AdmissionInput {
        readonly pass: 'initial' | 'after-authority-refresh';
        readonly admitted: Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance> | 'threw';
    }
}

/** Closed optional facts of one registered RTC ACK invocation; never admission or routing policy. */
export class ALInboundRtcAckObservation {
    private readonly dependencies: ALInboundRtcAckObservation.Dependencies;
    private readonly received: ALInboundRtcAckObservation.Received;
    private readonly sink: ALInboundRuntimeDiagnosticsSink;

    constructor(
        dependencies: ALInboundRtcAckObservation.Dependencies,
        received: ALInboundRtcAckObservation.Received,
        sink: ALInboundRuntimeDiagnosticsSink
    ) {
        this.dependencies = dependencies;
        this.received = received;
        this.sink = sink;
    }

    static tryCreate(
        dependencies: ALInboundRtcAckObservation.Dependencies,
        message: ALMessage | undefined,
        fromPeerId: string
    ): ALInboundRtcAckObservation | undefined {
        try {
            const sink = dependencies.inboundDiagnostics;
            if (!sink || message?.payload.typeId !== AL_CONTROL_ACK_TYPE_ID) {
                return;
            }
            return new this(
                dependencies,
                {
                    identity: Object.freeze({
                        controlMsgId: message.id.msgId,
                        controlSenderId: message.id.senderId,
                        fromPeerId,
                        toPeerId: dependencies.sessionId
                    }),
                    trace: Object.freeze(toALMessageTrace(message))
                },
                sink
            );
        }
        catch { /* Optional construction cannot block mandatory admission. */ }
    }

    callbackEntered(): void {
        try {
            recordALInboundDiagnostic(this.sink, {
                kind: 'rtc-ack-ingress',
                ...this.received.identity,
                carrier: 'rtc',
                stage: 'callback-entered',
                observedAtEpochMs: this.dependencies.epochNow(),
                ...this.received.trace
            });
        }
        catch { /* Optional projection and clock cannot block mandatory admission. */ }
    }

    admissionResult(input: ALInboundRtcAckObservation.AdmissionInput): void {
        try {
            const identity = {
                kind: 'rtc-ack-ingress',
                ...this.received.identity,
                carrier: 'rtc',
                pass: input.pass,
                observedAtEpochMs: this.dependencies.epochNow()
            } as const;
            const { trace } = this.received;
            let event: ALInboundRtcAckIngress;
            if (input.admitted === 'threw') {
                event = { ...identity, stage: 'admission-threw', ...trace };
            }
            else if (input.admitted.left) {
                event = {
                    ...identity,
                    stage: 'admission-returned',
                    outcome: 'rejected',
                    rejection: input.admitted.left.code,
                    ...trace
                };
            }
            else {
                event = {
                    ...identity,
                    stage: 'admission-returned',
                    outcome: 'accepted',
                    acceptance: input.admitted.right!.kind,
                    ...trace
                };
            }
            recordALInboundDiagnostic(this.sink, event);
        }
        catch { /* Observation never changes the actual acceptance or original thrown value. */ }
    }
}
