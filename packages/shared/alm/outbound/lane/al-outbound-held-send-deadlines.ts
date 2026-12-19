import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import { toKeyAsString } from '../../../queuebox/ResourceEntry.ts';
import { createDefaultBackgroundTimers, type Timers } from '../../../resilience/timers.ts';
import { BoundedDueSchedule } from '../../../resilience/timing/bounded-due-schedule.ts';
import { scheduleAtDeadline } from '../../../resilience/timing/schedule-at-deadline.ts';
import type { ALWorkAttemptResult } from '../../work/al-work-loop.ts';
import type { ALOutboundEffectSnapshot } from '../admission/al-outbound-admission-store.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundHeldSendExpiredDiagnostic,
    type ALOutboundMessageRuntime,
    type ALOutboundRuntimeDiagnosticsSink,
    type ALOutboundSettlementEmitter,
    type ALOutboundSettlementFact
} from '../al-outbound-message-runtime.ts';
import type { ALOutboundSendControls } from './al-outbound-send-controls.ts';
import type { ALOutboundDurableEffectKind } from './settle-al-outbound-claim.ts';

/**
 * The work rows one lane watches at once; a message holds one row per prepared copy. A hold past it is not watched:
 * its message reads `expired` only when its handle is read at the deadline, as every held send did before the watch.
 */
export const AL_OUTBOUND_HELD_SEND_DEADLINE_LIMIT = 1_024;

/** The longest a pass waits while the clock reads one value: the delay doubles from the remaining one up to this. */
const STALLED_CLOCK_MAX_REARM_MS = 250;

/** The work kinds that carry the message's own deadline, and so may state the message expired. */
export type ALOutboundMessageDeadlineKind = Extract<
    ALOutboundDurableEffectKind,
    'send-prepared' | 'admit-message' | 'dequeue-message'
>;

/** A message admission or transmission its lane released `not-ready` or for a retry, and the deadline it can lapse at. */
export interface ALOutboundHeldSend extends ALMessageTrace {
    /** The work row's queue key, the one the lane's next claim of it names. */
    readonly workKey: string;
    readonly msgId: string;
    readonly effectKind: ALOutboundMessageDeadlineKind;
    readonly deadlineAtMs: number;
}

/**
 * Message admission and transmission work may state message expiry: `send-prepared`, `admit-message` and foreign
 * dequeue rows carry the message's original deadline. Receipt and repair work do not themselves state message expiry,
 * including `ack-timeout` work retained until that same deadline so unspent retries survive downtime. Work whose
 * canonical message did not read has nothing to state it for.
 */
export function toALOutboundHeldSend<TPrepared>(
    effect: ALOutboundEffectSnapshot<TPrepared>
): ALOutboundHeldSend | undefined {
    const message = effect.canonicalMessage;
    const effectKind = effect.payload.kind;
    if (message === undefined || !statesALOutboundMessageDeadline(effectKind)) {
        return undefined;
    }
    return {
        workKey: toKeyAsString(effect.entry.key),
        msgId: message.id.msgId,
        effectKind,
        deadlineAtMs: effect.expireAtTimestamp,
        ...toALMessageTrace(message)
    };
}

/** The `expired` fact a lane states for message work at its deadline, whether a claim or the watch found it there. */
export function toALOutboundExpiredFact(heldSend: ALOutboundHeldSend, detail: string): ALOutboundSettlementFact {
    return { kind: 'expired', msgId: heldSend.msgId, traceId: heldSend.traceId, detail };
}

export namespace ALOutboundHeldSendDeadlines {
    export interface Input {
        /**
         * The lane's work clock and a one-shot timer. The work clock reads the time a claim's settlement is judged by
         * and, unlike the expiry clock, still reads while the runtime retires.
         */
        readonly timers: Timers;
        /** The most work rows watched at once. */
        readonly capacity: number;
        /** Whether the page cancelled or handed over the message, which then owes no expiry. */
        readonly isEnded: (msgId: string) => boolean;
        /** States the message `expired` to the lane's settlements. */
        readonly writeExpired: (heldSend: ALOutboundHeldSend) => void;
        /** Writes the `held-send-expired` diagnostic. */
        readonly writeDiagnostic: (heldSend: ALOutboundHeldSend) => void;
    }

    /** `full`: the bound refused the hold, which is then not watched. */
    export type HoldResult = 'held' | 'full' | 'disposed';

    /** One claim's attempt of a work row, from its start until it settles. */
    export interface Attempt {
        /**
         * Ends the attempt, thrown or answered: message work it released `not-ready` or for a retry is watched to its
         * deadline. A claim that decoded no work answers for the watched row it took. A retained attempt is followed
         * to its answer; one that rejects is recovered by the work loop later, so its row is watched as a retry.
         */
        settle(heldSend: ALOutboundHeldSend | undefined, outcome: ALWorkAttemptResult): void;
    }
}

/** A pass that found nothing due: the clock's reading and the delay armed after it. */
interface ALOutboundHeldSendIdlePass {
    readonly nowMs: number;
    readonly delayMs: number;
}

/** The claim an attempt runs under; `replaced` once a newer claim of its row started, which then decides the row. */
interface ALOutboundHeldSendClaim {
    readonly workKey: string;
    replaced: boolean;
}

/**
 * A row under an attempt: the watched row it took, if any, and `stated` once that row's message lapse was stated while
 * the attempt ran.
 */
interface ALOutboundHeldSendAttempt {
    readonly claim: ALOutboundHeldSendClaim;
    readonly heldSend: ALOutboundHeldSend | undefined;
    stated: boolean;
}

/**
 * The deadlines of the message work one lane released `not-ready` or for a retry, in memory. A held row whose release
 * lands at or near its deadline is never claimed again, and an expired row is never claimed, so without this watch no
 * owner states its lapse. A watched row stays watched through its next attempt: the watch does not state it while the
 * attempt runs, and an `expired` the attempt itself states gets the diagnostic. A row whose claim the work loop lost is
 * watched as any released row is: its next claim takes it, and if none does by its deadline the watch states it. A
 * message is stated once, whichever of its copies lapses first, but for the exceptions the outbound README lists: a
 * copy never watched, or one whose attempt outlived its work lease, released after the statement is held anew and
 * stated again. Only a lane whose rows no other process claims may use it: a row another process claimed and sent
 * would be stated expired here too. A browser without the Locks API, or whose lock request fails, breaks that: every
 * tab owns the work (the outbound README states it).
 */
export class ALOutboundHeldSendDeadlines {
    private readonly input: ALOutboundHeldSendDeadlines.Input;
    private readonly heldSends: BoundedDueSchedule<ALOutboundHeldSend>;
    /**
     * Every row under an attempt, by work key: its latest claim's; every claim's settle, thrown or answered, removes its
     * own only.
     */
    private readonly attempts = new Map<string, ALOutboundHeldSendAttempt>();
    private cancelTimer: (() => void) | undefined;
    /** The last pass, when it found nothing due. */
    private idlePass: ALOutboundHeldSendIdlePass | undefined;
    private disposed = false;

    constructor(input: ALOutboundHeldSendDeadlines.Input) {
        this.input = input;
        // One message may hold many copies; the bound is the lane's alone.
        this.heldSends = new BoundedDueSchedule({ capacity: input.capacity, capacityPerOwner: input.capacity });
    }

    /** Watches the held send's deadline, in place of any earlier hold of the same work row. */
    hold(heldSend: ALOutboundHeldSend): ALOutboundHeldSendDeadlines.HoldResult {
        if (this.disposed) {
            return 'disposed';
        }
        this.heldSends.remove(heldSend.workKey);
        const scheduled = this.heldSends.schedule({
            key: heldSend.workKey,
            owner: heldSend.msgId,
            dueAtMs: heldSend.deadlineAtMs,
            value: heldSend
        });
        this.arm();
        return scheduled === 'scheduled' ? 'held' : 'full';
    }

    /**
     * A claim took the work row: while its attempt runs, the attempt decides the row's fate. A newer claim of the row,
     * which the work loop makes only once it lost the older one, decides it in place of the older.
     */
    startAttempt(workKey: string): ALOutboundHeldSendDeadlines.Attempt {
        const claim: ALOutboundHeldSendClaim = { workKey, replaced: false };
        this.contain(() => {
            const watched = this.heldSends.take(workKey)?.value;
            // The older claim of the row was lost: its newer claim answers for the watched row it took, and its statement.
            const current = this.attempts.get(workKey);
            if (current !== undefined) {
                current.claim.replaced = true;
            }
            const older = watched === undefined ? current : undefined;
            this.attempts.set(workKey, {
                claim,
                heldSend: watched ?? older?.heldSend,
                stated: older?.stated ?? false
            });
        });
        return { settle: (heldSend, outcome) => this.settleAttempt(claim, heldSend, outcome) };
    }

    /** An `expired` the lane states itself, on a claim of a watched row, gets the diagnostic its lapse is owed. */
    recordSettlement(fact: ALOutboundSettlementFact): void {
        if (!isALOutboundExpiryFact(fact) || this.disposed) {
            return;
        }
        const owed = this.forgetMessage(fact.msgId);
        if (owed !== undefined) {
            this.contain(() => this.input.writeDiagnostic(owed));
        }
    }

    dispose(): void {
        this.disposed = true;
        this.cancelTimer?.();
        this.cancelTimer = undefined;
        this.heldSends.clear();
        this.attempts.clear();
    }

    private settleAttempt(
        claim: ALOutboundHeldSendClaim,
        heldSend: ALOutboundHeldSend | undefined,
        outcome: ALWorkAttemptResult
    ): void {
        this.contain(() => this.endAttempt(claim, heldSend, outcome));
    }

    private endAttempt(
        claim: ALOutboundHeldSendClaim,
        heldSend: ALOutboundHeldSend | undefined,
        outcome: ALWorkAttemptResult
    ): void {
        if (outcome.status === 'retained') {
            outcome.settled.then(
                (settled) => this.settleAttempt(claim, heldSend, settled),
                () => this.settleAttempt(claim, heldSend, { status: 'retry' })
            );
            return;
        }
        if (claim.replaced) {
            // A newer claim of the row took it once this one was lost, and decides it, whether or not it ended.
            return;
        }
        const attempt = this.attempts.get(claim.workKey);
        this.attempts.delete(claim.workKey);
        const watched = heldSend ?? attempt?.heldSend;
        if (watched === undefined || attempt?.stated === true) {
            return;
        }
        // A lost claim's row is watched as any released one is: where only this lane claims it, either its next claim
        // takes it from the watch, or no claim does, and an expired row is never claimed again. Where the Locks API is
        // missing or its request fails, every tab owns the work, and another tab's claim can send what this one states.
        if (outcome.status === 'not-ready' || outcome.status === 'retry') {
            this.hold(watched);
        }
        else if (
            heldSend === undefined && outcome.status === 'completed' &&
            this.input.timers.nowMs() >= watched.deadlineAtMs
        ) {
            // The claim ended the row silently past its deadline: before its work decoded, or with no canonical message.
            this.stateLapse(watched);
        }
    }

    /**
     * Every hold arms the timer again from the clock as it reads now, so a page whose timers fell behind its clock
     * states a lapse at the next hold. A timer still armed for a row an attempt took finds nothing due.
     */
    private arm(notBeforeAtMs = 0): void {
        this.cancelTimer?.();
        const nextDueAtMs = this.heldSends.getNextDueAtMs();
        this.cancelTimer = nextDueAtMs === undefined
            ? undefined
            : scheduleAtDeadline(this.input.timers, Math.max(nextDueAtMs, notBeforeAtMs), () => this.stateDue());
    }

    /** A statement that throws ends the pass; the timer armed after it states the rest. */
    private stateDue(): void {
        this.cancelTimer = undefined;
        let nowMs: number | undefined;
        let takenCount = 0;
        this.contain(() => {
            nowMs = this.input.timers.nowMs();
            for (let due = this.heldSends.takeDue(nowMs); due !== undefined; due = this.heldSends.takeDue(nowMs)) {
                takenCount += 1;
                this.stateLapse(due.value);
            }
        });
        if (this.disposed) {
            return;
        }
        const nextDueAtMs = this.heldSends.getNextDueAtMs();
        this.idlePass = takenCount === 0 && nowMs !== undefined && nextDueAtMs !== undefined
            ? computeALOutboundHeldSendIdlePass(this.idlePass, nowMs, nextDueAtMs)
            : undefined;
        const notBeforeAtMs = this.idlePass === undefined ? 0 : this.idlePass.nowMs + this.idlePass.delayMs;
        this.contain(() => this.arm(notBeforeAtMs));
    }

    private stateLapse(heldSend: ALOutboundHeldSend): void {
        this.forgetMessage(heldSend.msgId);
        if (this.input.isEnded(heldSend.msgId)) {
            return;
        }
        this.input.writeExpired(heldSend);
        this.input.writeDiagnostic(heldSend);
    }

    /**
     * Forgets every watched row of the message: its scheduled holds leave, and its rows under an attempt are marked so
     * their attempts do not watch them again. Answers a row of the message that was owed a statement, if any.
     */
    private forgetMessage(msgId: string): ALOutboundHeldSend | undefined {
        let owed = this.heldSends.takeOwned(msgId)[0]?.value;
        for (const attempt of this.attempts.values()) {
            if (attempt.heldSend?.msgId === msgId && !attempt.stated) {
                attempt.stated = true;
                owed ??= attempt.heldSend;
            }
        }
        return owed;
    }

    /** A failed statement or hold changes no work, as the runtime's settlement guard does for a throwing sink. */
    private contain(run: () => void): void {
        try {
            run();
        }
        catch (error) {
            console.error('AL outbound held-send deadline watch failed', error);
        }
    }
}

export interface CreateDefaultALOutboundHeldSendDeadlinesInput {
    readonly lane: ALStoreDurability;
    /** The lane's work clock, which still reads while the runtime retires. */
    readonly workClock: ALOutboundMessageRuntime.Clock;
    readonly sendControls: Pick<ALOutboundSendControls, 'isEnded'>;
    /** The lane's own emitter, so the statement is stamped with the lane. */
    readonly settlements: ALOutboundSettlementEmitter;
    readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
}

/** A lane's watch, stating each lapse to the lane's settlements and as a `held-send-expired` diagnostic. */
export function createDefaultALOutboundHeldSendDeadlines(
    input: CreateDefaultALOutboundHeldSendDeadlinesInput
): ALOutboundHeldSendDeadlines {
    const { schedule } = createDefaultBackgroundTimers();
    return new ALOutboundHeldSendDeadlines({
        timers: { nowMs: () => input.workClock.nowMs(), schedule },
        capacity: AL_OUTBOUND_HELD_SEND_DEADLINE_LIMIT,
        isEnded: (msgId) => input.sendControls.isEnded(msgId),
        writeExpired: (heldSend) =>
            input.settlements(
                toALOutboundExpiredFact(
                    heldSend,
                    'The message deadline passed while its send was held or waiting to retry.'
                )
            ),
        writeDiagnostic: (heldSend) =>
            writeALOutboundRuntimeDiagnostic(
                input.diagnostics,
                toALOutboundHeldSendExpiredDiagnostic(heldSend, input.lane)
            )
    });
}

function toALOutboundHeldSendExpiredDiagnostic(
    heldSend: ALOutboundHeldSend,
    lane: ALStoreDurability
): ALOutboundHeldSendExpiredDiagnostic {
    return {
        kind: 'held-send-expired',
        lane,
        msgId: heldSend.msgId,
        effectKind: heldSend.effectKind,
        deadlineAtMs: heldSend.deadlineAtMs,
        traceId: heldSend.traceId,
        corrId: heldSend.corrId
    };
}

/**
 * A clock that stopped (a closed server-clock session, until its lanes are disposed) answers the same remaining delay
 * on every pass, so a pass that finds nothing due at the reading the last idle pass found waits twice as long as that
 * one did, up to `STALLED_CLOCK_MAX_REARM_MS`. A live clock moves between passes and arms at the remaining delay; a
 * clock that stood still and moves again is stated within about as long as it stood still, at most that bound.
 */
function computeALOutboundHeldSendIdlePass(
    previous: ALOutboundHeldSendIdlePass | undefined,
    nowMs: number,
    nextDueAtMs: number
): ALOutboundHeldSendIdlePass {
    const remainingMs = nextDueAtMs - nowMs;
    if (previous?.nowMs !== nowMs) {
        return { nowMs, delayMs: remainingMs };
    }
    const doubledMs = Math.min(2 * Math.max(previous.delayMs, remainingMs), STALLED_CLOCK_MAX_REARM_MS);
    return { nowMs, delayMs: Math.max(doubledMs, remainingMs) };
}

/** A lane's statement that the message lapsed: its own `expired`, or an admission that answered the `expired` verdict. */
function isALOutboundExpiryFact(fact: ALOutboundSettlementFact): boolean {
    return fact.kind === 'expired' || (fact.kind === 'admission' && fact.verdict.kind === 'expired');
}

function statesALOutboundMessageDeadline(kind: ALOutboundDurableEffectKind): kind is ALOutboundMessageDeadlineKind {
    return kind === 'send-prepared' || kind === 'admit-message' || kind === 'dequeue-message';
}
