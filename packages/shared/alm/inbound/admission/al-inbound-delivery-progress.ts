import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { jsonEquals } from '../../../repository/state-utils.ts';
import { Either } from '../../../resilience/Either.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../../al-runtime-state-snapshots.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundDeliveryProgress,
    ALInboundUndeliveredOwnerMutation
} from '../al-inbound-admission-store.ts';
import type {
    ALInboundOrderedDeliverySnapshot,
    ALInboundResolvedDeliverySnapshot
} from '../al-inbound-ordering-validation.ts';
import { isALSessionConversation } from '../session-conversation/al-session-conversation.ts';
import { toALSessionDropped, type ALSessionDropped } from '../session-conversation/compute-al-session-telling.ts';
import type { ALInboundIndexedMarker } from './al-inbound-delivered-marker-index.ts';
import { resolveALOrderingObserverPriorSeq } from './resolve-al-ordering-observer-role.ts';

/** One ordered delivery's completion: what it read, and whether the application was handed the message. */
export interface ALInboundDeliveryCompletion {
    readonly trackKey: string;
    readonly seq: number;
    /** The slot as the completion read it; the write requires the stored slot to equal it but for its recorded copies. */
    readonly observedSlot: ALInboundResolvedDeliverySnapshot;
    /** The progress as the completion read it; the write requires the stored `completedThrough` to equal its. */
    readonly observedProgress: ALInboundDeliveryProgress;
    /** The owner row of a message the completion hands the application nothing of; `null` after a delivery. */
    readonly undeliveredOwner: ALInboundUndeliveredOwnerMutation | null;
    /** The `completedThrough` the delivery's readiness found it ready at (`computeALInboundDeliveryCompletion`). */
    readonly readyThrough: number;
    /**
     * A session's copy the page will not deliver, stored as a notice in its conversation's record by the same write, so
     * the app is told of it once, in its place, by the lane that tells notices: its plan refused it at its delivery, or
     * its delivery ended for good (`ALInboundOrderedDelivery.tellUnfinished`). `null` for any other completion.
     */
    readonly dropped: ALSessionDropped | null;
}

/**
 * The completion's write against what the store holds now: the progress moved to the position the stored slot and the
 * stored `completedThrough` place it at (`computeALInboundDeliveryCompletion`), and the delivered slot deleted, keeping
 * the later of the stored and observed expiry; the owner row of a message handed to no application marked so. `conflict`
 * when the stored `completedThrough` or the stored slot is not the one the completion read, or when those facts place no
 * completion; nothing is written then. The slot's recorded copies are not compared: a held copy that arrives after the
 * release records its pair there, and that copy is answered at its next retry, so it must not undo a completion whose
 * message the application already holds. A session's dropped copy stores its notice in its conversation's record and
 * leaves the progress where it stands: the lane that tells the notice moves it past, so no delivery after it goes first.
 */
export function computeALInboundDeliveryCompletionMutations(
    completion: ALInboundDeliveryCompletion,
    stored: ALInboundDeliveryCompletionStored
): Either<'conflict', readonly ALInboundAdmissionMutation[]> {
    const { trackKey, seq, observedProgress } = completion;
    const { slot: storedSlot, progress: storedProgress, record } = stored;
    if (
        storedSlot === undefined || storedProgress === undefined ||
        storedProgress.completedThrough !== observedProgress.completedThrough ||
        !jsonEquals(toGuardedSlot(storedSlot), toGuardedSlot(completion.observedSlot))
    ) {
        return Either.ofLeft('conflict');
    }
    const completes = computeALInboundDeliveryCompletion({
        completedThrough: storedProgress.completedThrough,
        seq,
        observation: storedSlot.plan.orderingRuntime,
        completesThrough: storedSlot.completesThrough,
        readyThrough: completion.readyThrough
    });
    if (completes === undefined) {
        return Either.ofLeft('conflict');
    }
    const noticed = completion.dropped !== null && isALSessionConversation(record)
        ? toALSessionDropped(record, completion.dropped)
        : undefined;
    return Either.ofRight([
        noticed === undefined
            ? {
                kind: 'set-delivery-progress',
                trackKey,
                value: {
                    completedThrough: completes,
                    expireAtTimestamp: Math.max(storedProgress.expireAtTimestamp, observedProgress.expireAtTimestamp)
                }
            }
            : { kind: 'set-ordering', trackKey, snapshot: noticed },
        { kind: 'delete-buffered', trackKey, seq },
        ...(completion.undeliveredOwner === null ? [] : [completion.undeliveredOwner])
    ]);
}

/** What the completion's write compares and builds on: the store's slot and progress, and, for a refusal, its record. */
export interface ALInboundDeliveryCompletionStored {
    readonly slot: ALInboundResolvedDeliverySnapshot | undefined;
    readonly progress: ALInboundDeliveryProgress | undefined;
    /** The track's ordering record; read only for a dropped copy, whose notice a session's record stores. */
    readonly record: ALOrderingTrackSnapshot | undefined;
}

/** Every fact of the slot the completion's guard compares: all but the pairs held copies recorded. */
function toGuardedSlot(
    slot: ALInboundResolvedDeliverySnapshot
): Omit<ALInboundResolvedDeliverySnapshot, 'copyCarriers'> {
    const { copyCarriers: _copyCarriers, ...guarded } = slot;
    return guarded;
}

export interface ALInboundDeliveryCompletionInput {
    readonly completedThrough: number;
    readonly seq: number;
    /** The observation the copy's admission recorded on its slot. */
    readonly observation: ALOrderingObservation;
    /** What the copy's slot says its completion reaches: `seq`, or past the copies a bounded hold passed after it. */
    readonly completesThrough: number;
    /** The `completedThrough` the delivery's readiness found it ready at. */
    readonly readyThrough: number;
}

/**
 * The progress a delivery moves its track to once it may follow `completedThrough`, past any omission: through its own
 * sequence, or through the expired copies a bounded hold passed after the run this copy ends, which no delivery will
 * complete. It may follow once the predecessor its slot records completed, or at the `completedThrough` its readiness
 * found it ready at: readiness decides what a slot cannot record, such as the WS server stepping over a sequence with
 * no stored slot (D1106), and a fact it read may change while the application holds the message, which must then not be
 * handed it again. `undefined` while it cannot complete.
 */
export function computeALInboundDeliveryCompletion(input: ALInboundDeliveryCompletionInput): number | undefined {
    const predecessorSeq = computeALInboundWaitedSeq(input.observation, input.seq);
    return input.seq > input.completedThrough &&
            (predecessorSeq <= input.completedThrough || input.completedThrough === input.readyThrough)
        ? input.completesThrough
        : undefined;
}

/** Whether a slot's completed delivery completes `seq`: its own sequence, or one its reach passes. */
export function isALInboundDeliveryReaching(
    slot: Readonly<{ seq: number; completesThrough: number; }>,
    seq: number
): boolean {
    return slot.seq <= seq && seq <= slot.completesThrough;
}

/** A delivery's place on its track: its sequence, and the progress its track's deliveries completed through. */
export interface ALInboundDeliveryPosition {
    readonly seq: number;
    readonly completedThrough: number;
}

/**
 * Whether the delivery at `position.seq` follows a slot's: the slot holds a delivery row, above the completed progress
 * and below that sequence. A held slot there holds none: the track's position passed it, so nothing will deliver it.
 */
export function isALInboundDeliveryOwedBelow(
    slot: Pick<ALInboundOrderedDeliverySnapshot, 'seq' | 'delivery'>,
    position: ALInboundDeliveryPosition
): boolean {
    return slot.delivery !== undefined && position.completedThrough < slot.seq && slot.seq < position.seq;
}

/**
 * Whether a slot's completed delivery steps over `seq`: the slot waits on a predecessor below `seq`, so its completion
 * moves the progress past a sequence no delivery of its own will complete.
 */
export function isALInboundDeliveryPassing(
    slot: Pick<ALInboundOrderedDeliverySnapshot, 'seq' | 'plan'>,
    seq: number
): boolean {
    return computeALInboundWaitedSeq(slot.plan.orderingRuntime, slot.seq) < seq && seq < slot.seq;
}

/**
 * The observation a slot records once the held slots `deleted` are gone: a slot that waited on a deleted one waits
 * instead on what that one waited on, past every deleted slot in the chain, as an omission waits on its prior. A slot
 * that waited on none of them keeps its observation.
 */
export function toALInboundObservationPastDeleted(
    observation: ALOrderingObservation,
    deleted: readonly Pick<ALInboundOrderedDeliverySnapshot, 'seq' | 'plan'>[]
): ALOrderingObservation {
    const waitedSeq = computeALOrderingDeliveryPredecessorSeq(observation);
    let priorSeq = waitedSeq;
    let passed = deleted.find((slot) => slot.seq === priorSeq);
    while (passed !== undefined) {
        priorSeq = computeALInboundWaitedSeq(passed.plan.orderingRuntime, passed.seq);
        passed = deleted.find((slot) => slot.seq === priorSeq);
    }
    return priorSeq === waitedSeq ? observation : { ...observation, status: 'omitted', priorSeq };
}

export interface ALInboundWitnessedProgressInput {
    readonly completedThrough: number;
    /** The track position before the witness, `0` when the receiver held none. */
    readonly previousPosition: number;
    readonly witnessedPosition: number;
}

/**
 * A witnessed copy is never delivered, so the progress passes it once every delivery up to the previous position
 * completed; a delivery still owed below keeps the progress where it is.
 */
export function computeALInboundWitnessedCompletedThrough(input: ALInboundWitnessedProgressInput): number {
    return input.completedThrough >= input.previousPosition
        ? Math.max(input.completedThrough, input.witnessedPosition)
        : input.completedThrough;
}

/** The sequence the delivery of the copy at `seq` waits on: the one its observation records, else the one just below. */
export function computeALInboundWaitedSeq(observation: ALOrderingObservation, seq: number): number {
    return computeALOrderingDeliveryPredecessorSeq(observation) ?? seq - 1;
}

/**
 * The sequence a tracked copy's delivery waits on: none before an entry (`0`), the prior its observation waits on
 * (`computeALOrderingWaitedPriorSeq`), `seq - 1` otherwise. Read from the observation its admission recorded on the
 * copy's slot.
 */
export function computeALOrderingDeliveryPredecessorSeq(observation: ALOrderingObservation): number | undefined {
    if (observation.seq === undefined) {
        return undefined;
    }
    if (observation.status === 'entered') {
        return 0;
    }
    return computeALOrderingWaitedPriorSeq(observation) ?? observation.seq - 1;
}

/**
 * The prior a copy's observation waits on: the one an omission names, or the one a gap ended at. A slot rewritten past a
 * deleted one reads `omitted` with what that one waited on. `undefined` for an observation that waits on no prior.
 */
function computeALOrderingWaitedPriorSeq(observation: ALOrderingObservation): number | undefined {
    const { status, priorSeq, lastContiguousSeq } = observation;
    return status === 'omitted' || (status === 'gap' && priorSeq !== undefined && priorSeq > (lastContiguousSeq ?? 0))
        ? priorSeq
        : undefined;
}

/** A buffered copy as its release reads it: its message, and the observation its admission recorded on its slot. */
export interface ALInboundBufferedCopy extends Pick<ALBufferedOrderedMessageSnapshot, 'seq' | 'msg'> {
    readonly plan: Pick<ALMessageHandlingPlan, 'orderingRuntime'>;
}

export interface ToALInboundBufferedPriorSeqsInput {
    readonly buffered: readonly ALInboundBufferedCopy[];
    /** The track's buffered sequences as its snapshot holds them: one with no copy in `buffered` has lost its slot. */
    readonly bufferedSeqs: readonly number[];
    readonly selfPeerId: string;
    /** The track's position, no lower than which the WS server reads a carrier prior. */
    readonly lastContiguousSeq: number;
}

/**
 * The positions each buffered copy is released at, by its sequence: the prior it names for this receiver, the prior its
 * slot's observation waits on, and each buffered sequence between that prior and the copy whose slot is gone. They
 * differ for a held copy rewritten past slots a newer message of its supersedence key deleted. Its record names the top
 * deleted sequence and its rewrite what the lowest deleted slot waited on, which the copy that closes the gap, or the
 * bounded hold, reaches. The next-sequence rule can carry the position onto any deleted sequence of the chain instead,
 * from a stored copy just below it or from the gap-closing copy itself, and the rewrite kept none of them: the track's
 * snapshot still lists each. They are the WS server's: every stored copy has an entry, empty for a copy with none, so its
 * release tells a stored copy from a sequence whose slot is gone.
 */
export function toALInboundBufferedPriorSeqs(
    input: ToALInboundBufferedPriorSeqsInput
): Readonly<Record<number, readonly number[]>> {
    const storedSeqs = new Set(input.buffered.map((copy) => copy.seq));
    const vanishedSeqs = input.bufferedSeqs.filter((seq) => !storedSeqs.has(seq));
    return Object.fromEntries(input.buffered.flatMap((copy) => {
        const recordPriorSeq = resolveALOrderingObserverPriorSeq({
            msg: copy.msg,
            selfPeerId: input.selfPeerId,
            observer: 'every-track',
            lastContiguousSeq: input.lastContiguousSeq
        });
        const waitedPriorSeq = computeALOrderingWaitedPriorSeq(copy.plan.orderingRuntime);
        const passedSeqs = waitedPriorSeq === undefined
            ? []
            : vanishedSeqs.filter((seq) => waitedPriorSeq < seq && seq < copy.seq);
        const priorSeqs = [...new Set([recordPriorSeq, waitedPriorSeq, ...passedSeqs])]
            .filter((priorSeq) => priorSeq !== undefined);
        return [[copy.seq, priorSeqs]];
    }));
}

/** The delivered markers a committed write sets, as a capped store's marker index records them. */
export function toALInboundDeliveredMarkers(
    mutations: readonly ALInboundAdmissionMutation[]
): readonly ALInboundIndexedMarker[] {
    return mutations.flatMap((mutation) =>
        mutation.kind === 'set-delivery-progress'
            ? [{ trackKey: mutation.trackKey, expireAtTimestamp: mutation.value.expireAtTimestamp }]
            : []
    );
}
