import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import { NonRetryableException } from '../../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { isNotReadyException } from '../../../queuebox/resource-inbox/not-ready-exception.ts';
import type { Key, ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { BoundedConcurrencyAdmission } from '../../../resilience/bounded-concurrency-admission.ts';
import { settleAllInOrder } from '../../../resilience/settle-all-in-order.ts';
import { toError } from '../../../resilience/to-error.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type { ALDeliveryAdmissionVerdict } from '../../delivery/al-delivery-lifecycle.ts';
import type { ALWorkAttemptResult, ALWorkBatchDiagnostics } from '../../work/al-work-loop.ts';
import type { ALWorkClaim, ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundCommitBundle,
    ALOutboundEffectSnapshot
} from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundCapturedPolicy } from '../admission/al-outbound-admission-validation.ts';
import { resolveALOutboundAppliedDequeueAuthority } from '../admission/compute-al-outbound-dispatch-plan.ts';
import type { ALOutboundDispatchAdmission } from '../al-outbound-dispatch-admission.ts';
import type {
    ALOutboundDequeueAuthority,
    ALOutboundMessageRuntime,
    ALOutboundSettlementEmitter
} from '../al-outbound-message-runtime.ts';
import { toALOutboundQueueClaimIdentity } from '../attempt-identity/al-outbound-attempt-identity.ts';
import type { ALOutboundComputedDto } from '../compute-al-outbound-dispatch.ts';
import type { ALOutboundReceiptWorkEvidence } from './al-outbound-receipt-observation.ts';
import {
    toALOrderingBatchSequences,
    toALOutboundFollowerOrder,
    type ALOrderingBatchSequences
} from './compute-al-outbound-group-sent-positions.ts';
import {
    readALOutboundDequeueWait,
    toALOutboundBatchPredecessorSeqs,
    toALOutboundDequeueFrontOutcome,
    type ALOutboundDequeueFront
} from './read-al-outbound-dequeue-wait.ts';
import { recordALOutboundDequeueTiming } from './record-al-outbound-dequeue-timing.ts';
import {
    recordALOutboundClaimAdmissionVerdict,
    type ALOutboundClaimAttemptSettlement,
    type ALOutboundClaimObservation
} from './settle-al-outbound-claim.ts';
import {
    resolveALOutboundCompletedTrackIndexEndCause,
    toALOutboundFailedTrackIndexEndCause,
    writeALOutboundTrackIndexEnd,
    type ALOutboundTrackIndexEndCause
} from './write-al-outbound-track-index-end.ts';

/** How many rows of one dequeued batch read their gate and authority wait at once. */
const AL_OUTBOUND_DEQUEUED_FRONT_CONCURRENCY = 2;

export namespace ALOutboundDequeuedAdmission {
    export type TimingStage =
        | 'reservation-return'
        | 'admission-start'
        | 'pending-authority-read-start'
        | 'pending-authority-read-end'
        | 'authority-read-start'
        | 'authority-read-end'
        | 'admission-read-end'
        | 'admission-commit-start'
        | 'admission-commit-end'
        | 'ordered-dispatch-start'
        | 'admission-end'
        | 'attempt-settled';

    export interface TimingEvent {
        readonly stage: TimingStage;
        readonly lane?: ALStoreDurability;
        readonly workerId?: string;
        readonly batchStartedAtMs?: number;
        readonly key: Key;
        readonly attempts: number;
        readonly claimStartedAtEpochMs: number | undefined;
        readonly batchIndex: number;
        readonly publicationKey?: Key;
        readonly outcome?: string;
        readonly verdict?: ALDeliveryAdmissionVerdict['kind'];
        readonly reason?: string;
    }

    /** The claimed row identity and position required by server timing translation. */
    export interface TimingMember {
        readonly effect: Readonly<{ entry: ResourceEntry; attempts: number; }>;
        readonly batchIndex: number;
    }

    /** Source facts cross the optional port; only the server timing owner constructs log details. */
    export type TimingObservation =
        | Readonly<{ kind: 'work-batch'; lane: ALStoreDurability; batch: ALWorkBatchDiagnostics; }>
        | Readonly<{
            kind: 'admission-group';
            lane: ALStoreDurability;
            entry: ResourceEntry;
            memberCount: number;
            startedAtMs: number;
            decisionDurationMs: number;
            bundleDurationMs: number;
            outcome: 'not-attempted' | 'committed' | 'conflict' | 'expired' | 'error';
        }>
        | Readonly<{
            kind: 'reservation-returns';
            lane: ALStoreDurability;
            workerId: string;
            batchStartedAtMs: number;
            claims: readonly ALWorkClaim[];
            dequeueTypes: ReadonlySet<string>;
        }>
        | Readonly<{
            kind: 'admission-stage';
            stage: TimingStage;
            member: TimingMember;
            outcome?: string;
            publicationKey?: Key;
        }>
        | Readonly<{
            kind: 'attempt-settled';
            settlement: ALOutboundClaimAttemptSettlement;
            outcome: string;
        }>;

    export type TimingSink = (observation: TimingObservation) => void;

    export interface Dependencies<TPrepared> {
        readonly runtime: ALOutboundMessageRuntime.Dependencies<TPrepared>;
        /** The store of the lane these rows admit through. */
        readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
        /** One sender's dispatches under one fence when they can share it; each keeps its own answer. */
        readonly commitDispatchPlans: (
            dispatches: readonly ALOutboundDispatchAdmission.Input<TPrepared>[]
        ) => Promise<readonly PromiseSettledResult<ALOutboundComputedDto<TPrepared>>[]>;
        /** Aborts with the runtime; a dequeue wait also ends once its claim is lost (`getClaimSignal`). */
        readonly sendSignal: AbortSignal;
        /** The signal that aborts once the work loop loses the claim of the row at `key` (`ALWorkLoop.getClaimSignal`). */
        readonly getClaimSignal: (key: Key) => AbortSignal;
        /** The claim's row as last renewed, or as first claimed once it is not held (`ALWorkLoop.readClaimEntry`). */
        readonly readClaimedRow: (claim: ALWorkClaim) => Promise<ResourceEntry>;
        readonly settlements: ALOutboundSettlementEmitter;
        readonly timing: TimingSink | undefined;
    }

    /** One dequeued row of a batch, with the evidence its attempt records. */
    export interface Member<TPrepared> {
        readonly effect: ALOutboundEffectSnapshot<TPrepared>;
        readonly evidence: ALOutboundReceiptWorkEvidence | undefined;
        readonly observation: ALOutboundClaimObservation;
        readonly batchIndex: number;
    }
}

/** Admits foreign queue rows as outbound messages: one row alone, or the rows of one batch together. */
export class ALOutboundDequeuedAdmission<TPrepared> {
    private readonly dependencies: ALOutboundDequeuedAdmission.Dependencies<TPrepared>;

    constructor(dependencies: ALOutboundDequeuedAdmission.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    /** One dequeued row admitted on its own: a batch of one. */
    async admitDequeuedMessage(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        evidence: ALOutboundReceiptWorkEvidence | undefined,
        observation: ALOutboundClaimObservation
    ): Promise<ALWorkAttemptResult> {
        const [attempt] = this.admitDequeuedMessages([{ effect, evidence, observation, batchIndex: 0 }]);
        return await attempt!;
    }

    /**
     * The dequeued rows of one batch: each passes its gate and reads its decision surface, the rows of one
     * sender commit under one fence (each alone when they cannot share it), then each row's after-admission
     * effect runs in follower order. Every row keeps its own attempt and its own breaker charge, exactly as alone.
     */
    admitDequeuedMessages(
        members: readonly ALOutboundDequeuedAdmission.Member<TPrepared>[]
    ): readonly Promise<ALWorkAttemptResult>[] {
        const batch = toALOrderingBatchSequences(members.map((member) => member.effect.canonicalMessage));
        const gating = new BoundedConcurrencyAdmission({ maxConcurrent: AL_OUTBOUND_DEQUEUED_FRONT_CONCURRENCY });
        const fronts = members.map((member) => gating.admit(() => this.readDequeuedFront(member, batch)));
        const reads = this.readDequeuedDispatches(members, fronts);
        const commits = this.commitDequeuedDispatches(reads, members);
        const attempts = Promise.allSettled(fronts).then((settled) =>
            this.finishInFollowerOrder({ members, fronts, reads, commits }, toALOutboundFinishOrder(members, settled))
        );
        return members.map((_member, index) => attempts.then((started) => started[index]!));
    }

    /**
     * Each row finishes once the row before it in the order has: a track whose rows of this batch follow their
     * predecessor finishes by ascending sequence, so a recipient receives that track's rows of one batch in sequence
     * order; every other row finishes in claim order.
     */
    private finishInFollowerOrder(
        batch: ALOutboundDequeuedBatch<TPrepared>,
        order: readonly number[]
    ): readonly Promise<ALWorkAttemptResult>[] {
        const attempts = new Map<number, Promise<ALWorkAttemptResult>>();
        let previous: Promise<void> = Promise.resolve();
        for (const index of order) {
            const attempt = previous.then(() => this.finishDequeuedMember(batch, index));
            attempts.set(index, attempt);
            previous = attempt.then(() => undefined, () => undefined);
        }
        return batch.members.map((_member, index) => attempts.get(index)!);
    }

    private async finishDequeuedMember(
        batch: ALOutboundDequeuedBatch<TPrepared>,
        index: number
    ): Promise<ALWorkAttemptResult> {
        const member = batch.members[index]!;
        try {
            const front = await batch.fronts[index]!;
            const outcome = front.kind === 'held'
                ? front.attempt
                : await this.chargeDequeued(() =>
                    this.finishDequeuedAdmission({ member, read: batch.reads[index]!, commits: batch.commits, index })
                );
            await this.writeTrackIndexEnd(
                member,
                await resolveALOutboundCompletedTrackIndexEndCause({
                    outcome,
                    read: batch.reads[index]!,
                    commits: batch.commits,
                    index
                })
            );
            this.recordTiming(member, 'admission-end', outcome.status);
            return outcome;
        }
        catch (error) {
            this.recordTiming(member, 'admission-end', 'error');
            await this.writeTrackIndexEnd(member, toALOutboundFailedTrackIndexEndCause(toError(error)));
            throw error;
        }
    }

    private async writeTrackIndexEnd(
        member: ALOutboundDequeuedAdmission.Member<TPrepared>,
        cause: ALOutboundTrackIndexEndCause<TPrepared>
    ): Promise<void> {
        await writeALOutboundTrackIndexEnd({
            store: this.dependencies.admissionStore,
            msg: member.effect.canonicalMessage,
            cause,
            diagnostics: this.dependencies.runtime.diagnostics
        });
    }

    /** The gate and the authority wait: an outcome they decide is never a breaker charge. */
    private async readDequeuedFront(
        member: ALOutboundDequeuedAdmission.Member<TPrepared>,
        batch: ALOrderingBatchSequences
    ): Promise<ALOutboundDequeueFront> {
        this.recordTiming(member, 'admission-start');
        member.evidence?.recordStage('dequeue-gate');
        const { resilience } = this.dependencies.runtime.dequeue;
        if (resilience.isNotAllowedThroughToDequeue()) {
            const readyAtMs = this.readNowMs() + resilience.toCircuitOpenBackoffMs();
            return { kind: 'held', attempt: { status: 'not-ready', readyAtMs } };
        }
        this.recordTiming(member, 'pending-authority-read-start');
        try {
            const front = await readALOutboundDequeueWait({
                effect: member.effect,
                batch,
                readAuthority: this.dependencies.runtime.readDequeuedAdmissionAuthority,
                settlements: this.dependencies.settlements,
                clock: this.dependencies.runtime.clock,
                signal: AbortSignal.any([
                    this.dependencies.sendSignal,
                    this.dependencies.getClaimSignal(member.effect.entry.key)
                ])
            });
            this.recordTiming(member, 'pending-authority-read-end', toALOutboundDequeueFrontOutcome(front));
            return front;
        }
        catch (error) {
            this.recordTiming(member, 'pending-authority-read-end', 'error');
            throw error;
        }
    }

    /**
     * Once every front has settled, the rows that passed read together: each row's authority and every row's
     * supersedence start in one turn, so a backend that batches one turn's reads answers the whole group in the
     * rounds of one row, and one shared statement per store holds one connection rather than one per row.
     */
    private readDequeuedDispatches(
        members: readonly ALOutboundDequeuedAdmission.Member<TPrepared>[],
        fronts: readonly Promise<ALOutboundDequeueFront>[]
    ): readonly Promise<ALOutboundDequeuedRead<TPrepared> | undefined>[] {
        const started = Promise.allSettled(fronts).then((settled) =>
            this.startDequeuedReads(
                members,
                settled.map((front) => front.status === 'fulfilled' ? front.value : undefined)
            )
        );
        return members.map((_member, index) => started.then((reads) => reads[index]));
    }

    private startDequeuedReads(
        members: readonly ALOutboundDequeuedAdmission.Member<TPrepared>[],
        fronts: readonly (ALOutboundDequeueFront | undefined)[]
    ): readonly (Promise<ALOutboundDequeuedRead<TPrepared>> | undefined)[] {
        const reading = members.flatMap((member, index) => {
            const msg = member.effect.canonicalMessage;
            const front = fronts[index];
            return front?.kind === 'passed' && msg !== undefined ? [{ member, msg, front }] : [];
        });
        const supersedence = this.dependencies.admissionStore.readMessageSupersedence(reading.map(({ msg }) => msg));
        const reads = new Map(reading.map(({ member, msg, front }, position) => [
            member,
            this.readDequeuedDispatch({
                member,
                msg,
                batchPredecessorSeqs: front.batchPredecessorSeqs,
                superseded: readMemberSupersedence(supersedence, position)
            })
        ]));
        return members.map((member, index) =>
            fronts[index]?.kind === 'passed'
                ? reads.get(member) ?? Promise.reject(new NonRetryableException('Dequeued work has no message'))
                : undefined
        );
    }

    /**
     * The row's authority reads beside its supersedence; a corrupt read fails the row first, before any other. The
     * row stays at its authority stage until the authority answers, so a failure names the read that failed first.
     */
    private async readDequeuedDispatch(
        input: ALOutboundDequeuedReadInput<TPrepared>
    ): Promise<ALOutboundDequeuedRead<TPrepared>> {
        const { member, msg, batchPredecessorSeqs, superseded } = input;
        const { effect, evidence } = member;
        evidence?.recordStage('dequeue-authority');
        const dequeueAuthority = this.readDequeuedAuthority(member, msg).then((authority) => {
            evidence?.recordStage('dequeue-supersedence');
            return authority;
        });
        await settleAllInOrder<ALOutboundDequeueAuthority | 'expired' | boolean | undefined>(
            [dequeueAuthority, superseded],
            (failure) => failure instanceof ALAdmissionCorruptionError
        );
        if (await superseded) {
            this.recordTiming(member, 'admission-read-end', 'superseded');
            return { kind: 'superseded' };
        }
        const authority = await dequeueAuthority;
        if (authority === 'expired') {
            this.recordTiming(member, 'admission-read-end', 'expired');
            evidence?.recordAdmission('expired');
            recordALOutboundClaimAdmissionVerdict(member.observation, {
                kind: 'expired',
                detail: EXPIRED_ADMISSION_DETAIL
            });
            return { kind: 'expired' };
        }
        const runtime = this.dependencies.runtime;
        this.recordTiming(member, 'admission-read-end', 'dispatch');
        evidence?.recordStage('dequeue-commit');
        return {
            kind: 'dispatch',
            dispatch: {
                msg,
                dequeueAuthority: authority,
                batchPredecessorSeqs,
                planner: runtime.planDequeuedMessage,
                intent: 'dequeue',
                phase: 'dequeue',
                origin: 'drain',
                readClaimedRow: () => this.dependencies.readClaimedRow(member.observation.claim),
                options: {
                    observedOutboxEntry: effect.entry,
                    claimedOutboxEntry: effect.entry,
                    // The first reservation names the attempt: a renewal moves its stamp, never its sends' identity.
                    attemptIdentity: toALOutboundQueueClaimIdentity(
                        effect.attempts,
                        effect.entry.dequeueAudit.startTs?.toString() ?? null
                    )
                }
            }
        };
    }

    private async readDequeuedAuthority(
        member: ALOutboundDequeuedAdmission.Member<TPrepared>,
        msg: ALMessage
    ): Promise<ALOutboundDequeueAuthority | 'expired' | undefined> {
        const { readDequeueAuthority } = this.dependencies.runtime;
        if (readDequeueAuthority === undefined) {
            return undefined;
        }
        this.recordTiming(member, 'authority-read-start');
        try {
            const authority = await readDequeueAuthority(msg, member.effect.entry);
            this.recordTiming(member, 'authority-read-end', 'ok');
            return authority;
        }
        catch (error) {
            this.recordTiming(member, 'authority-read-end', 'error');
            throw error;
        }
    }

    /** Every row's read settles first; then each sender's dispatches commit together, in row order. */
    private async commitDequeuedDispatches(
        reads: readonly Promise<ALOutboundDequeuedRead<TPrepared> | undefined>[],
        members: readonly ALOutboundDequeuedAdmission.Member<TPrepared>[]
    ): Promise<readonly (PromiseSettledResult<ALOutboundComputedDto<TPrepared>> | undefined)[]> {
        const dispatches = (await Promise.allSettled(reads)).map((read) =>
            read.status === 'fulfilled' && read.value?.kind === 'dispatch' ? read.value.dispatch : undefined
        );
        const indexesBySender = new Map<string, number[]>();
        dispatches.forEach((dispatch, index) => {
            if (dispatch !== undefined) {
                const senderId = dispatch.msg.id.senderId;
                indexesBySender.set(senderId, [...(indexesBySender.get(senderId) ?? []), index]);
            }
        });
        const commits: (PromiseSettledResult<ALOutboundComputedDto<TPrepared>> | undefined)[] = dispatches.map(
            () => undefined
        );
        await Promise.all([...indexesBySender.values()].map(async (indexes) => {
            for (const index of indexes) {
                this.recordTiming(members[index]!, 'admission-commit-start');
            }
            try {
                const settled = await this.dependencies.commitDispatchPlans(indexes.map((index) => dispatches[index]!));
                indexes.forEach((index, position) => {
                    commits[index] = settled[position];
                    const result = settled[position];
                    this.recordTiming(
                        members[index]!,
                        'admission-commit-end',
                        result?.status ?? 'missing'
                    );
                });
            }
            catch (error) {
                for (const index of indexes) {
                    this.recordTiming(members[index]!, 'admission-commit-end', 'error');
                }
                throw error;
            }
        }));
        return commits;
    }

    /**
     * Only a committed dispatch reaches its after-admission: a conflict rejects and an expiry carries no bundle, so
     * the bundle a dispatch carries here is the one its commit wrote, and its captured policy needs no read back. The
     * row it hands is the one its commit stored, so the dequeue authority goes with it only when it was read for it.
     */
    private async finishDequeuedAdmission(input: ALOutboundDequeuedFinishInput<TPrepared>): Promise<ALWorkOutcome> {
        const { member, read, commits, index } = input;
        const admission = await read;
        if (admission?.kind !== 'dispatch') {
            return { status: 'completed' };
        }
        const commit = (await commits)[index];
        if (commit === undefined) {
            throw new TypeError('A dequeued dispatch reached no commit');
        }
        if (commit.status === 'rejected') {
            throw commit.reason;
        }
        const computed = commit.value;
        member.evidence?.recordAdmission(computed.verdict.kind);
        recordALOutboundClaimAdmissionVerdict(member.observation, computed.verdict);
        if (computed.verdict.kind === 'unroutable' && computed.verdict.reason === 'no-route') {
            return { status: 'retry' };
        }
        const [entry] = computed.entries;
        if (computed.msg && entry) {
            member.evidence?.recordStage('dequeue-after-admission');
            this.recordOrderedDispatchStart(member, entry.key, computed.verdict.kind);
            await this.dependencies.runtime.afterDequeueAdmission?.(computed.msg, entry, {
                committedPolicy: assertBundleSentPolicy(computed.bundle),
                dequeueAuthority: resolveALOutboundAppliedDequeueAuthority(
                    admission.dispatch.dequeueAuthority,
                    entry.key,
                    admission.dispatch.options.observedOutboxEntry?.key
                )
            });
        }
        return { status: 'completed' };
    }

    private recordTiming(
        member: ALOutboundDequeuedAdmission.Member<TPrepared>,
        stage: ALOutboundDequeuedAdmission.TimingStage,
        outcome?: string
    ): void {
        recordALOutboundDequeueTiming(this.dependencies.timing, {
            kind: 'admission-stage',
            stage,
            member,
            outcome
        });
    }

    private recordOrderedDispatchStart(
        member: ALOutboundDequeuedAdmission.Member<TPrepared>,
        publicationKey: Key,
        outcome: string
    ): void {
        recordALOutboundDequeueTiming(this.dependencies.timing, {
            kind: 'admission-stage',
            stage: 'ordered-dispatch-start',
            member,
            outcome,
            publicationKey
        });
    }

    /**
     * The breaker's whole accounting for one admitted row: the work loop turns a rejection and a thrown
     * store error alike into an outcome, so an attempt that never returns still owes a charge. A typed
     * `retry` (no current route for the row) is an expected outcome and charges nothing, and neither does a
     * failure the resilience leaves with its row.
     */
    private async chargeDequeued(run: () => Promise<ALWorkOutcome>): Promise<ALWorkOutcome> {
        const { resilience } = this.dependencies.runtime.dequeue;
        try {
            const outcome = await run();
            if (outcome.status !== 'retry') {
                resilience.success();
            }
            return outcome;
        }
        catch (error) {
            const failure = toError(error);
            if (!isNotReadyException(failure) && resilience.isServerFailure(failure)) {
                resilience.failure();
            }
            throw error;
        }
    }

    private readNowMs(): number {
        return this.dependencies.runtime.clock.nowMs();
    }
}

/** What a dequeued row's read decided: superseded or expired already, or the dispatch it commits. */
type ALOutboundDequeuedRead<TPrepared> =
    | Readonly<{ kind: 'superseded'; }>
    | Readonly<{ kind: 'expired'; }>
    | Readonly<{ kind: 'dispatch'; dispatch: ALOutboundDispatchAdmission.Input<TPrepared>; }>;

const EXPIRED_ADMISSION_DETAIL = 'The sent admission expired with its message before the dequeue read it';

interface ALOutboundDequeuedReadInput<TPrepared> {
    readonly member: ALOutboundDequeuedAdmission.Member<TPrepared>;
    readonly msg: ALMessage;
    readonly batchPredecessorSeqs: readonly number[];
    readonly superseded: Promise<boolean>;
}

/** One member's answer from the group's supersedence read: its own value, or its own failure. */
async function readMemberSupersedence(
    supersedence: Promise<readonly PromiseSettledResult<boolean>[]>,
    position: number
): Promise<boolean> {
    const settled = (await supersedence)[position]!;
    if (settled.status === 'rejected') {
        throw settled.reason;
    }
    return settled.value;
}

/**
 * The captured policy a committed dequeue dispatch writes with its message's sent admission: every dequeue result that
 * hands a row on (the admitted dispatch and the signed held row) writes one.
 */
function assertBundleSentPolicy<TPrepared>(
    bundle: ALOutboundCommitBundle<TPrepared> | undefined
): ALOutboundCapturedPolicy {
    const sent = bundle?.mutations.find((mutation) => mutation.kind === 'set-sent-message');
    if (sent?.kind !== 'set-sent-message') {
        throw new TypeError('A committed dequeue dispatch wrote no sent admission');
    }
    return sent.policy;
}

/** The members' indexes in the order they finish: a track that holds a follower by ascending sequence. */
function toALOutboundFinishOrder<TPrepared>(
    members: readonly ALOutboundDequeuedAdmission.Member<TPrepared>[],
    fronts: readonly PromiseSettledResult<ALOutboundDequeueFront>[]
): readonly number[] {
    return toALOutboundFollowerOrder(members.map((_member, index) => index), (index) => {
        const msg = members[index]!.effect.canonicalMessage;
        const front = fronts[index]!;
        const batchPredecessorSeqs = toALOutboundBatchPredecessorSeqs(front);
        return msg === undefined ? undefined : { msg, batchPredecessorSeqs };
    });
}

/** One batch's rows and where each stands: its front, its read and the batch's commits. */
interface ALOutboundDequeuedBatch<TPrepared> {
    readonly members: readonly ALOutboundDequeuedAdmission.Member<TPrepared>[];
    readonly fronts: readonly Promise<ALOutboundDequeueFront>[];
    readonly reads: readonly Promise<ALOutboundDequeuedRead<TPrepared> | undefined>[];
    readonly commits: Promise<readonly (PromiseSettledResult<ALOutboundComputedDto<TPrepared>> | undefined)[]>;
}

interface ALOutboundDequeuedFinishInput<TPrepared> {
    readonly member: ALOutboundDequeuedAdmission.Member<TPrepared>;
    readonly read: Promise<ALOutboundDequeuedRead<TPrepared> | undefined>;
    readonly commits: Promise<readonly (PromiseSettledResult<ALOutboundComputedDto<TPrepared>> | undefined)[]>;
    readonly index: number;
}
