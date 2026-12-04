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
 * The held sends one lane watches at once. A hold past it is not watched: its message reads `expired` only when its
 * handle is read at the deadline, as every held send did before the watch.
 */
export const AL_OUTBOUND_HELD_SEND_DEADLINE_LIMIT = 1_024;

/** The work kinds that carry the message's own deadline, and so may state the message expired. */
export type ALOutboundMessageDeadlineKind = Extract<
    ALOutboundDurableEffectKind,
    'send-prepared' | 'admit-message' | 'dequeue-message'
>;

/** A message admission or transmission its lane released `not-ready`, and the deadline it can lapse at. */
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
        /** The lane's clock and a one-shot timer; the clock is the one a claim compares a deadline with. */
        readonly timers: Timers;
        readonly capacity: number;
        /** Whether the page cancelled or handed over the message, which then owes no expiry. */
        readonly isEnded: (msgId: string) => boolean;
        readonly stateExpiry: (heldSend: ALOutboundHeldSend) => void;
    }

    /** `full`: the bound refused the hold, which is then not watched. */
    export type HoldResult = 'held' | 'full' | 'disposed';
}

/**
 * The deadlines of the held sends one lane released `not-ready`, in memory. A held row whose release lands at or near
 * its deadline is never claimed again, and an expired row is never claimed, so without this watch no owner states its
 * lapse. The lane forgets a held send when it claims its row again; at the deadline the watch states the expiry of
 * every held send whose message the page did not end. Only a lane whose rows no other process claims may use it: a
 * row another process claimed and sent would be stated expired here too.
 */
export class ALOutboundHeldSendDeadlines {
    private readonly input: ALOutboundHeldSendDeadlines.Input;
    private readonly heldSends: BoundedDueSchedule<ALOutboundHeldSend>;
    private cancelTimer: (() => void) | undefined;
    private armedAtMs: number | undefined;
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
     * Holds message work whose claim settled `not-ready`, or whose retained attempt later does. The work handler owns
     * a retained attempt's failure; the watch only reads its answer.
     */
    holdWhenNotReady(heldSend: ALOutboundHeldSend | undefined, outcome: ALWorkAttemptResult): void {
        if (heldSend === undefined) {
            return;
        }
        if (outcome.status === 'not-ready') {
            this.hold(heldSend);
        }
        else if (outcome.status === 'retained') {
            outcome.settled.then(
                (settled) => {
                    if (settled.status === 'not-ready') {
                        this.hold(heldSend);
                    }
                },
                () => undefined
            );
        }
    }

    /** Forgets the work row a claim took again: that claim decides its fate. */
    release(workKey: string): void {
        this.heldSends.remove(workKey);
    }

    dispose(): void {
        this.disposed = true;
        this.cancelTimer?.();
        this.cancelTimer = undefined;
        this.heldSends.clear();
    }

    /** A timer stays armed for an earlier deadline whose hold was released; it then finds nothing due and re-arms. */
    private arm(): void {
        const nextDueAtMs = this.heldSends.getNextDueAtMs();
        if (nextDueAtMs === undefined || nextDueAtMs === this.armedAtMs) {
            return;
        }
        this.cancelTimer?.();
        this.armedAtMs = nextDueAtMs;
        this.cancelTimer = scheduleAtDeadline(this.input.timers, nextDueAtMs, () => this.stateDue());
    }

    private stateDue(): void {
        this.armedAtMs = undefined;
        this.cancelTimer = undefined;
        const nowMs = this.input.timers.nowMs();
        for (let due = this.heldSends.takeDue(nowMs); due !== undefined; due = this.heldSends.takeDue(nowMs)) {
            if (!this.input.isEnded(due.value.msgId)) {
                this.input.stateExpiry(due.value);
            }
        }
        this.arm();
    }
}

export interface CreateDefaultALOutboundHeldSendDeadlinesInput {
    readonly lane: ALStoreDurability;
    readonly clock: ALOutboundMessageRuntime.Clock;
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
        timers: { nowMs: () => input.clock.nowMs(), schedule },
        capacity: AL_OUTBOUND_HELD_SEND_DEADLINE_LIMIT,
        isEnded: (msgId) => input.sendControls.isEnded(msgId),
        stateExpiry: (heldSend) => {
            input.settlements(
                toALOutboundExpiredFact(
                    heldSend,
                    'A held send reached the message deadline before an attempt could run.'
                )
            );
            writeALOutboundRuntimeDiagnostic(
                input.diagnostics,
                toALOutboundHeldSendExpiredDiagnostic(heldSend, input.lane)
            );
        }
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
