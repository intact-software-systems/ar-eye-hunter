import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import { toKeyAsString } from '../../../queuebox/ResourceEntry.ts';
import { createDefaultBackgroundTimers, type Timers } from '../../../resilience/timers.ts';
import { BoundedDueSchedule } from '../../../resilience/timing/bounded-due-schedule.ts';
import { scheduleAtDeadline } from '../../../resilience/timing/schedule-at-deadline.ts';
import type { ALWorkAttemptResult } from '../../work/al-work-handler.ts';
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
}

/** A watched row under an attempt; `stated` once its message's lapse was stated while the attempt ran. */
interface ALOutboundHeldSendAttempt {
    readonly heldSend: ALOutboundHeldSend;
    stated: boolean;
}

/**
 * The deadlines of the message work one lane released `not-ready` or for a retry, in memory. A held row whose release
 * lands at or near its deadline is never claimed again, and an expired row is never claimed, so without this watch no
 * owner states its lapse. A watched row stays watched through its next attempt: the watch does not state it while the
 * attempt runs, and an `expired` the attempt itself states gets the diagnostic. A message is stated once, whichever of
 * its copies lapses first. Only a lane whose rows no other process claims may use it: a row another process claimed
 * and sent would be stated expired here too.
 */
export class ALOutboundHeldSendDeadlines {
    private readonly input: ALOutboundHeldSendDeadlines.Input;
    private readonly heldSends: BoundedDueSchedule<ALOutboundHeldSend>;
    /** Watched rows under an attempt, by work key; at most as many as the lane's claims in flight. */
    private readonly attempts = new Map<string, ALOutboundHeldSendAttempt>();
    private cancelTimer: (() => void) | undefined;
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

    /** A claim took the work row again: while its attempt runs, the attempt decides the row's fate. */
    startAttempt(workKey: string): void {
        const watched = this.heldSends.take(workKey);
        if (watched !== undefined) {
            this.attempts.set(workKey, { heldSend: watched.value, stated: false });
        }
    }

    /**
     * Ends a claim's attempt: message work it released `not-ready` or for a retry is watched to its deadline. A retained
     * attempt is followed to its answer, which the work handler owns, so a failed answer only ends the attempt here.
     */
    settleAttempt(workKey: string, heldSend: ALOutboundHeldSend | undefined, outcome: ALWorkAttemptResult): void {
        if (outcome.status === 'retained') {
            outcome.settled.then(
                (settled) => this.contain(() => this.settleAttempt(workKey, heldSend, settled)),
                () => this.attempts.delete(workKey)
            );
            return;
        }
        const attempt = this.attempts.get(workKey);
        this.attempts.delete(workKey);
        if (heldSend === undefined || attempt?.stated === true) {
            return;
        }
        if (outcome.status === 'not-ready' || outcome.status === 'retry') {
            this.hold(heldSend);
        }
    }

    /** An `expired` the lane states itself, on a claim of a watched row, gets the diagnostic its lapse is owed. */
    recordSettlement(fact: ALOutboundSettlementFact): void {
        if (fact.kind !== 'expired' || this.disposed) {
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

    /**
     * Every hold arms the timer again from the clock as it reads now, so a page whose timers fell behind its clock
     * states a lapse at the next hold. A timer still armed for a row an attempt took finds nothing due.
     */
    private arm(): void {
        this.cancelTimer?.();
        const nextDueAtMs = this.heldSends.getNextDueAtMs();
        this.cancelTimer = nextDueAtMs === undefined
            ? undefined
            : scheduleAtDeadline(this.input.timers, nextDueAtMs, () => this.stateDue());
    }

    /** A statement that throws ends the pass; the timer armed after it states the rest. */
    private stateDue(): void {
        this.cancelTimer = undefined;
        this.contain(() => {
            const nowMs = this.input.timers.nowMs();
            for (let due = this.heldSends.takeDue(nowMs); due !== undefined; due = this.heldSends.takeDue(nowMs)) {
                this.stateLapse(due.value);
            }
        });
        if (!this.disposed) {
            this.contain(() => this.arm());
        }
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
            if (attempt.heldSend.msgId === msgId && !attempt.stated) {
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
                    'A held send reached the message deadline before an attempt could run.'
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

function statesALOutboundMessageDeadline(kind: ALOutboundDurableEffectKind): kind is ALOutboundMessageDeadlineKind {
    return kind === 'send-prepared' || kind === 'admit-message' || kind === 'dequeue-message';
}
