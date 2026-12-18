import { isNotReadyException } from '../../../queuebox/resource-inbox/not-ready-exception.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALDeliveryAdmissionVerdict } from '../../delivery/al-delivery-lifecycle.ts';
import type { ALWorkAttemptResult, ALWorkClaimRun } from '../../work/al-work-loop.ts';
import type { ALWorkClaim } from '../../work/al-work-queue-port.ts';
import type {
    ALOutboundDurableEffect,
    ALOutboundEffectSnapshot
} from '../admission/al-outbound-admission-store.ts';
import {
    computeALOutboundCommitConflictDelta,
    type ALOutboundCommitConflictCount
} from '../admission/commit-fences/al-outbound-commit-conflicts.ts';
import type { ALOutboundDequeuedAdmission } from './al-outbound-dequeued-admission.ts';
import { toALOutboundHeldSend, type ALOutboundHeldSend } from './al-outbound-held-send-deadlines.ts';
import type { ALOutboundReceiptWorkEvidence } from './al-outbound-receipt-observation.ts';
import { recordALOutboundDequeueTiming } from './record-al-outbound-dequeue-timing.ts';
import {
    toALOutboundAnsweredClaimRunOutcome,
    toALOutboundThrownClaimRunOutcome,
    type ALOutboundClaimRunOutcome
} from './to-al-outbound-claim-run-outcome.ts';

/** The evidence a claim's attempt publishes once it settles; a claim whose work never decoded has none. */
export interface ALOutboundClaimObservation {
    evidence: ALOutboundReceiptWorkEvidence | undefined;
    /** The effect the claimed row held, once its work decoded. */
    work: ALOutboundClaimWork | undefined;
    /** The message work whose deadline the lane watches if the claim settles `not-ready`; none for other work. */
    heldSend: ALOutboundHeldSend | undefined;
    timing?: ALOutboundDequeuedAdmission.TimingSink;
    terminalReason?: string;
    verdict?: ALDeliveryAdmissionVerdict['kind'];
}

/** The effects an outbound work row holds; a kind does not depend on the type of the prepared copy a send carries. */
export type ALOutboundDurableEffectKind = ALOutboundDurableEffect<never>['kind'];

/** The effect a claimed outbound row held. */
export interface ALOutboundClaimWork {
    readonly effectId: string;
    readonly payloadKind: ALOutboundDurableEffectKind;
}

/**
 * One run of a claim of an outbound batch as its drain states it: the effect its row held, whether `expedite()` claimed
 * it and which of its runs this is, when the run started and what running it cost, then what it answered and why it did
 * not complete. A run that threw is stated too.
 */
export interface ALOutboundClaimRun extends ALOutboundClaimWork, ALWorkClaimRun, ALOutboundClaimRunOutcome {
    /** When its settlement began to be awaited: a claim of a group shares the group's start. */
    readonly startedAtMs: number;
    readonly durationMs: number;
    /**
     * The writes of the lane's store that lost while the run ran, by write and fence; a turn the batch ran beside it (a
     * dequeue group's) counts here too. A `conflict` run names the commit in `thrownMessage` and the fence here.
     */
    readonly commitConflicts: readonly ALOutboundCommitConflictCount[];
}

/**
 * What a claim answered the work loop, or what it threw (normalized, as the work loop normalizes it), which its lane
 * rethrows, with its one run when its timing was wanted and its work decoded. A lane with no diagnostics sink takes no
 * run.
 */
export type ALOutboundSettledClaim =
    | Readonly<{ kind: 'answered'; result: ALWorkAttemptResult; runs: readonly ALOutboundClaimRun[]; }>
    | Readonly<{ kind: 'threw'; error: Error; runs: readonly ALOutboundClaimRun[]; }>;

/** The work attempt and physical claim identity handed from the lane or group to settlement. */
export interface ALOutboundClaimAttemptSettlement {
    readonly attempt: Promise<ALWorkAttemptResult>;
    readonly observed: ALOutboundClaimObservation;
    readonly claim: ALWorkClaim;
    readonly batchIndex: number;
}

export interface ALOutboundClaimSettlement<TPrepared> extends ALOutboundClaimAttemptSettlement {
    /** The run the work loop states the claim is in. */
    readonly claimRun: ALWorkClaimRun;
    readonly capture: ALOutboundReceiptWorkEvidence.Capture<TPrepared> | undefined;
    readonly readNowMs: () => number;
    /** Whether anyone reads the claim's run: without a diagnostics sink the clock is not read for it. */
    readonly timed: boolean;
    /** The lane store's lost writes so far (`getCommitConflictCounts`), read at the run's start and end when timed. */
    readonly readCommitConflicts: () => readonly ALOutboundCommitConflictCount[];
}

/** A claim keeps stage details only when it is a timed foreign outbox row. */
export function createALOutboundClaimObservation(
    claim: ALWorkClaim,
    timing: ALOutboundDequeuedAdmission.TimingSink | undefined,
    dequeueTypes: ReadonlySet<string>
): ALOutboundClaimObservation {
    const observed: ALOutboundClaimObservation = { evidence: undefined, work: undefined, heldSend: undefined };
    if (timing !== undefined && dequeueTypes.has(claim.entry.typeId)) {
        observed.timing = timing;
    }
    return observed;
}

/** What the claim's decoded work is, for its run and for the lane's watch of a held send. */
export function recordALOutboundClaimWork<TPrepared>(
    observed: ALOutboundClaimObservation,
    work: ALOutboundEffectSnapshot<TPrepared>
): void {
    observed.work = { effectId: work.effectId, payloadKind: work.payload.kind };
    observed.heldSend = toALOutboundHeldSend(work);
}

export function recordALOutboundClaimTerminalReason(
    observed: ALOutboundClaimObservation,
    reason: string
): void {
    if (observed.timing !== undefined) {
        observed.terminalReason = reason;
    }
}

/** Retains the already-computed admission decision for this claim's terminal marker. */
export function recordALOutboundClaimAdmissionVerdict(
    observed: ALOutboundClaimObservation,
    verdict: ALDeliveryAdmissionVerdict
): void {
    if (observed.timing !== undefined) {
        observed.verdict = verdict.kind;
        observed.terminalReason = 'reason' in verdict ? verdict.reason : undefined;
    }
}

export function createALOutboundClaimEvidence<TPrepared>(
    capture: ALOutboundReceiptWorkEvidence.Capture<TPrepared> | undefined,
    claim: ALOutboundReceiptWorkEvidence.Claim<TPrepared>
): ALOutboundReceiptWorkEvidence | undefined {
    try {
        return capture?.createEvidence(claim);
    }
    catch {
        // Optional evidence construction cannot change the claim's effects or release.
        return undefined;
    }
}

/**
 * A claim runs from the moment its settlement is awaited: at once alone, and from the group's start in a group. A claim
 * that threw states its run too, and hands its error back for its lane to rethrow. The run is built only once the
 * answer is decided, so a read for it can never turn an answer into a throw.
 */
export async function settleALOutboundClaim<TPrepared>(
    settlement: ALOutboundClaimSettlement<TPrepared>
): Promise<ALOutboundSettledClaim> {
    const started = settlement.timed ? readALOutboundClaimRunStart(settlement) : undefined;
    const decided = await decideALOutboundClaim(settlement);
    const runs = started === undefined ? [] : toALOutboundClaimRuns(settlement, started, decided.runOutcome);
    return decided.kind === 'answered'
        ? { kind: 'answered', result: decided.result, runs }
        : { kind: 'threw', error: decided.error, runs };
}

/** When a timed claim run started, and its store's lost writes at that moment. */
interface ALOutboundClaimRunStart {
    readonly startedAtMs: number;
    readonly conflictsBefore: readonly ALOutboundCommitConflictCount[];
}

/** What the claim answers or throws, and how its run states that; nothing here reads for the run. */
type ALOutboundDecidedClaim =
    | Readonly<{ kind: 'answered'; result: ALWorkAttemptResult; runOutcome: ALOutboundClaimRunOutcome; }>
    | Readonly<{ kind: 'threw'; error: Error; runOutcome: ALOutboundClaimRunOutcome; }>;

async function decideALOutboundClaim<TPrepared>(
    settlement: ALOutboundClaimSettlement<TPrepared>
): Promise<ALOutboundDecidedClaim> {
    try {
        const answered = await settleALOutboundAttempt(settlement);
        return {
            kind: 'answered',
            result: answered.result,
            runOutcome: toALOutboundAnsweredClaimRunOutcome(answered.result, answered.awaitingAuthority)
        };
    }
    catch (thrown) {
        const error = toError(thrown);
        return { kind: 'threw', error, runOutcome: toALOutboundThrownClaimRunOutcome(error) };
    }
}

function readALOutboundClaimRunStart<TPrepared>(
    settlement: ALOutboundClaimSettlement<TPrepared>
): ALOutboundClaimRunStart | undefined {
    try {
        return { startedAtMs: settlement.readNowMs(), conflictsBefore: settlement.readCommitConflicts() };
    }
    catch {
        // A run is emission only: a read for it that fails drops the run, never the claim.
        return undefined;
    }
}

function toALOutboundClaimRuns<TPrepared>(
    settlement: ALOutboundClaimSettlement<TPrepared>,
    started: ALOutboundClaimRunStart,
    runOutcome: ALOutboundClaimRunOutcome
): readonly ALOutboundClaimRun[] {
    const { work } = settlement.observed;
    if (work === undefined) {
        return [];
    }
    // `readyAtMs` was appended after `commitConflicts`, and a drain's claims are matched as serialized text.
    const { readyAtMs, ...answer } = runOutcome;
    try {
        return [{
            ...work,
            ...settlement.claimRun,
            startedAtMs: started.startedAtMs,
            durationMs: Math.max(0, settlement.readNowMs() - started.startedAtMs),
            ...answer,
            commitConflicts: computeALOutboundCommitConflictDelta(
                started.conflictsBefore,
                settlement.readCommitConflicts()
            ),
            readyAtMs
        }];
    }
    catch {
        // A run is emission only: a read for it that fails drops the run, never the claim's answer.
        return [];
    }
}

/** An attempt's answer, and the planner's not-ready it was turned from, if it was. */
interface ALOutboundAnsweredAttempt {
    readonly result: ALWorkAttemptResult;
    readonly awaitingAuthority: Error | undefined;
}

/** A claim's attempt as the work loop sees it, with its evidence published whatever it answered. */
async function settleALOutboundAttempt<TPrepared>(
    settlement: ALOutboundClaimSettlement<TPrepared>
): Promise<ALOutboundAnsweredAttempt> {
    const { capture, observed } = settlement;
    let result: ALWorkAttemptResult | undefined;
    try {
        result = await settlement.attempt;
        return { result, awaitingAuthority: undefined };
    }
    catch (error) {
        // A planner that is still waiting for authority owes no attempt: reschedule, never charge it.
        if (error instanceof Error && isNotReadyException(error)) {
            result = { status: 'not-ready', readyAtMs: settlement.readNowMs() + error.delayMs };
            return { result, awaitingAuthority: error };
        }
        throw error;
    }
    finally {
        try {
            if (capture !== undefined) {
                observed.evidence?.publish(capture.observer, result);
            }
        }
        finally {
            if (observed.timing !== undefined) {
                recordALOutboundDequeueTiming(observed.timing, {
                    kind: 'attempt-settled',
                    settlement,
                    outcome: result?.status ?? 'error'
                });
            }
        }
    }
}
