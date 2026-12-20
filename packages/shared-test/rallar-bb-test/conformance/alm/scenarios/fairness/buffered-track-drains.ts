import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { computeSenderBodyMs } from '../../alm-conformance-cell-parts.ts';
import { ALM_INBOUND_DIAGNOSTICS_TOPIC, toVerdictTimeoutMs } from '../../alm-conformance-diagnostic-waits.ts';
import {
    toHeldFaultCommands,
    toHeldMessageFaultCommands,
    toHeldSendCommands,
    toRtcDropFaultCommand,
    toRtcRewriteFaultCommand
} from '../../alm-conformance-fault-commands.ts';
import { toAdmissionCommands, toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toOrderingKey, toSentCommands } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import { toPauseCommand } from '../../to-pause-command.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';
import { FAIRNESS_SEND_INTERVAL_MS } from './to-send-loop-command.ts';

/**
 * How many sequences, from 3, arrive ahead of seq 2, so seq 2's arrival releases them all at once: 64 on every carrier,
 * the most this cell has proven a buffered release to carry. The maintainer ruled on 2026-12-19, "Keep the test as
 * strong as today, so 64 is it?", to keep 64 over `rtc` too and raise `ALM_LANE_FAMILY_TIMEOUT_MS` for it, since the
 * cell's worst case, 4 s a send, beside `ordering-skips-told` passed the earlier limit. A loop cannot name them: its
 * index counts from 0 with no offset, a sequence is a number a loop does not substitute, and an outer loop fixes an
 * inner loop's index before it runs. So each is a literal send with a pause after it, and one iteration of a loop holds
 * them all, so they share one budget.
 */
const BUFFERED_COUNT = 64;
/**
 * The most one buffered send and its pause may take. Unlike a progress-bounded loop, the buffered sends need a fixed
 * budget: every one of them must outlive the loop and the drain (`computeBufferedTrackTtlMs`), within a volatile
 * session's 5-minute age bound. A send awaits its admission commit, so its pace is the runner's storage latency:
 * `churn-bounded-tracks`'s sends averaged 328 to 648 ms an iteration on GitHub runners (runs 45009025510 to
 * 45068154152) and 1,326 ms on run 45258793437, whose runner read storage at 4 ms an operation.
 */
const BUFFERED_SEND_ITERATION_CEILING_MS = 2_000;
const BUFFERED_TRACK_LIFETIME = 'the buffered track\'s lifetime';
const HELD_SEQ = 2;
const BUFFERED_SEQS = Array.from({ length: BUFFERED_COUNT }, (_, offset) => offset + HELD_SEQ + 1);
const BUFFERED_SENDS_BUDGET_MS = BUFFERED_SEQS.length * BUFFERED_SEND_ITERATION_CEILING_MS;
/** The receiver counts the track once the sender cued that seq 2 is released and admitted. */
const RELEASED_CUE = `released-${HELD_SEQ}`;
/** A count above zero starts with a digit from 1 to 9, and `promoted` is the last key `effect-drain` emits. */
const NONZERO_LEADING_DIGITS = 9;

/**
 * D190: seq 2 arrives after the buffered sends of one ordering key, and the receiver delivers them all: seq 3 to 66 on
 * both carriers. The sender's head only moves forward, so the sends leave in order and the transport reorders them: seq
 * 1 opens the receiver's track, seq 2 is held by its message id over `ws` and lost by it over `rtc`
 * ({@link toHeldSeqSendCommands}), the later sends are held by the type while they are sent, at the runner's pace, and
 * leave together, then seq 2 is released (over `rtc`: its loss ends). A browser session gives a gap up 7 to 10.5 s
 * after it opens, so the gap must not open while the sends are paced out: it opens at the release of the later sends
 * and closes one fault command later. A receiver with no position enters a recorded track at its first copy, so seq 1
 * goes first: an entry at seq 3 would leave seq 2 below it. The sends ask for no receipt: the receiver cannot
 * acknowledge the later sends before seq 2 arrives, so a receipted send would wait out its ACK retries one after the
 * other. They are bare, without an admission observation each, and paced. Over `rtc` the receiver is the hop that
 * buffered them, so one of its inbound batches states a buffered release it ran by hand-on. The cell runs over both
 * carriers: over `ws` the server NACKs the gap at each later frame's arrival, and every report of the held seq 2 is the
 * same gap, so the sender's one retransmit is charged once and the hold's release delivers it (D573). Over `ws` the
 * server is the hop that buffers the track and releases it when seq 2 arrives, so the receiver reads the arrivals and
 * the promotion observation is the RTC receiver's.
 */
export const bufferedTrackDrains: AlmConformanceScenarioDefinition = {
    scenarioId: 'buffered-track-drains',
    scenarioKey: 'buffered-track-drains',
    tags: FULL_TAGS,
    carriers: ['ws', 'rtc'],
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toRecipeRunExtensionMs: computeReleasedCueWaitMs,
    toSenderCommands: toBufferedSenderCommands,
    toRecipientCommands: (receiver) => [
        ...toCueListenCommands(toCueStep(receiver)),
        { ...toCueWait(toCueStep(receiver), RELEASED_CUE), timeoutMs: computeReleasedCueWaitMs(receiver) },
        toReceivedCommand({ ...receiver, index: 1, count: BUFFERED_SEQS.length + 2, absent: false }),
        ...(receiver.input.carrier === 'rtc' ? [toPromotionWait(receiver)] : [])
    ]
};

/** The sender's sends, then its cue that seq 2 is released and admitted. */
function toBufferedSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [...toBufferedSends(sender), ...toReleasedCueCommands(sender)];
}

/** The cue has left the page once its handle reads `transport-accepted`. */
function toReleasedCueCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return toCueSendCommands(toCueStep(sender), RELEASED_CUE);
}

/**
 * The receiver listens in its arming run and waits for the cue, which opens with the sender's body, so the wait covers
 * that body up to and including the cue; the sender does not lead with a cue subscription. It is the cell's longest
 * step: each role's recipe runs that much longer than an ordinary one. The count then opens at the cue, with a positive
 * window, and reads every arrival its page logged, those before the count started too.
 */
function computeReleasedCueWaitMs(step: AlmConformanceStepInput): number {
    return computeSenderBodyMs(step, toBufferedSenderCommands, `the receiver's wait for the ${RELEASED_CUE} cue`);
}

function toBufferedSends(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const ttlMs = computeBufferedTrackTtlMs(sender);
    return [
        { ...toTrackSend(sender, 1), ttlMs },
        ...toSentCommands({ ...sender, index: 1 }),
        ...toHeldSeqSendCommands(sender, [{ ...toTrackSend(sender, HELD_SEQ), ttlMs }]),
        ...toBufferedHoldCommands(sender, 'hold'),
        {
            kind: 'loop',
            commandId: toCommandId(sender, 'buffered-sends'),
            count: 1,
            timeoutMs: BUFFERED_SENDS_BUDGET_MS,
            commands: BUFFERED_SEQS.flatMap((seq) => [
                { ...toTrackSend(sender, seq), ttlMs },
                toPauseCommand(sender, `pause-${seq}`, FAIRNESS_SEND_INTERVAL_MS)
            ])
        },
        ...toReleaseCommands(sender)
    ];
}

/**
 * Seq 2's send under its fault. Over `ws` it is held at submission ({@link toHeldSendCommands}). Over `rtc` it is lost
 * on the wire, as the maintainer ruled on 2026-12-20 ("Lose message 2 on the wire"): the type's hold covers it until its
 * message id is known, then every copy of it leaves without its proof and the receiver refuses it, so its first send
 * completes. An RTC `drop` cannot lose a copy: it settles the attempt before submission, which the sender reads as
 * `not-ready`. A send held at submission over `rtc` would stay pending, and the sender sends no later message of the
 * track while an earlier first send is pending (D1128): seq 3 to 66 would wait behind it and the receiver would buffer
 * none of them. `hold-buffered` follows the type hold's release at once, before seq 2's next attempt, so over `rtc` it
 * is a fault the page meets after seq 2's loss ({@link toBufferedHoldCommands}): no copy of seq 2 is held again.
 */
function toHeldSeqSendCommands(
    sender: AlmConformanceStepInput,
    send: readonly RallarBlackBoxTestCommand[]
): readonly RallarBlackBoxTestCommand[] {
    const step = { ...sender, index: HELD_SEQ };
    if (sender.input.carrier !== 'rtc') {
        return toHeldSendCommands(step, send);
    }
    return [
        ...toHeldFaultCommands(step, 'hold', 'until-cleared'),
        ...send,
        toRtcRewriteFaultCommand(sender, {
            name: `lose-message-${HELD_SEQ}-rtc`,
            frames: { sendIndex: HELD_SEQ },
            rewrite: 'strip-proof',
            remaining: 'until-cleared'
        }),
        ...toHeldFaultCommands(step, 'release', 0)
    ];
}

/**
 * The hold of the later sends, by the scenario's type, and its release. Over `ws` it is the type hold that covered seq
 * 2. Over `rtc` it is a fault of its own: a page meets its faults in the order they were first injected and the first
 * that matches a frame acts on it, and injecting a fault id again keeps its place. The type hold that covered seq 2 was
 * injected before seq 2's loss and would drop seq 2's next attempt, so its copy would wait for `release-buffered`; this
 * hold is injected after the loss, so every copy of seq 2 meets its loss first and leaves stripped while the later sends
 * are held.
 */
function toBufferedHoldCommands(
    sender: AlmConformanceStepInput,
    phase: 'hold' | 'release'
): readonly RallarBlackBoxTestCommand[] {
    const name = `${phase}-buffered`;
    const remaining = phase === 'hold' ? 'until-cleared' : 0;
    return sender.input.carrier === 'rtc'
        ? [toRtcDropFaultCommand(sender, `${name}-rtc`, remaining)]
        : toHeldFaultCommands(sender, name, remaining);
}

/**
 * The buffered sends leave together once they are all sent, and seq 2 right after them (over `rtc` its first send
 * already completed, so only its repair follows), and its admission is observed: the receiver's gap is open from seq
 * 3's arrival until seq 2's, one fault command later. The cell assumes that gap closes before a browser session's 7 to
 * 10.5 s wait (ruled 2026-12-17) runs out; that is a premise, not a promise. Over `rtc` a sender that resends the held
 * backlog out of sequence order breaks it; its lane ledger entry names that cause.
 */
function toReleaseCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const step = { ...sender, index: HELD_SEQ };
    const name = `release-message-${HELD_SEQ}`;
    return [
        ...toBufferedHoldCommands(sender, 'release'),
        ...(sender.input.carrier === 'rtc'
            ? [toRtcRewriteFaultCommand(sender, {
                name: `${name}-rtc`,
                frames: { sendIndex: HELD_SEQ },
                rewrite: 'strip-proof',
                remaining: 0
            })]
            : toHeldMessageFaultCommands(step, name, 0)),
        ...toAdmissionCommands(step)
    ];
}

/**
 * Every send's lifetime. Seq 2 is the earliest send still live at the drain: it must outlive the held block that
 * carries its own send, with the faults that move its hold from the type to its message id (over `rtc`: to its
 * strip-proof loss), the buffered sends' loop, its release and admission, the cue, and the receiver's count, which
 * opens at the cue; the count's window is a verdict's. The block's fault before seq 2's send adds its own budget, which
 * only lengthens the lifetime.
 */
function computeBufferedTrackTtlMs(sender: AlmConformanceStepInput): number {
    const heldBlockMs = computeCommandsTimeoutMs(
        toHeldSeqSendCommands(sender, [toTrackSend(sender, HELD_SEQ)]),
        BUFFERED_TRACK_LIFETIME
    );
    const afterLoopMs = computeCommandsTimeoutMs([
        ...toReleaseCommands(sender),
        ...toReleasedCueCommands(sender)
    ], BUFFERED_TRACK_LIFETIME);
    const holdBufferedMs = computeCommandsTimeoutMs(
        toBufferedHoldCommands(sender, 'hold'),
        BUFFERED_TRACK_LIFETIME
    );
    return heldBlockMs + holdBufferedMs + BUFFERED_SENDS_BUDGET_MS + afterLoopMs +
        toVerdictTimeoutMs(sender.input.deadlineMs);
}

/** A track send without its lifetime: its command timeout reads none, so the lifetime can be sized from it. */
function toTrackSend(sender: AlmConformanceStepInput, seq: number): RallarBlackBoxTestMessagesSendCommand {
    return toSendCommand({
        ...sender,
        index: seq,
        payload: { marker: sender.scenarioId, seq },
        delivery: {
            reliability: 'at-least-once',
            ack: 'none',
            commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS,
            orderingKey: toOrderingKey(sender),
            seq
        }
    });
}

/**
 * An inbound `effect-drain` whose `promoted` count is above zero. A substring cannot exclude zero, so the loop reads
 * one leading digit per iteration and stops at the first a drain states. `promoted` counts every delivery a batch ran
 * by hand-on, but in this cell the track's in-order copies arrive one at a time, so every hand-on it reads is of a
 * buffered release. The wait reads its own cell's history, so no earlier cell's drain can match. The loop runs after
 * the arrivals and reads that history.
 */
function toPromotionWait(receiver: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return {
        kind: 'loop',
        commandId: toCommandId(receiver, 'promoted-release'),
        count: NONZERO_LEADING_DIGITS,
        until: 'first-success',
        commands: [{
            kind: 'wait',
            commandId: toCommandId(receiver, 'promoted-digit'),
            match: {
                kind: 'diagnostic',
                topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
                payloadPath: 'data',
                contains: '"promoted":{loop.iteration}'
            },
            timeoutMs: RESPONSE_MARGIN_MS
        }]
    };
}
