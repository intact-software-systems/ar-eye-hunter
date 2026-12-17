import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { computeSenderBodyMs } from '../../alm-conformance-cell-parts.ts';
import { ALM_INBOUND_DIAGNOSTICS_TOPIC, toVerdictTimeoutMs } from '../../alm-conformance-diagnostic-waits.ts';
import { toHeldMessageFaultCommands, toHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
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
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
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
 * The most one buffered send and its pause may take. Unlike a progress-bounded loop, the buffered sends need a fixed
 * budget: every one of them must outlive the loop and the drain (`computeBufferedTrackTtlMs`), within a volatile
 * session's 5-minute age bound. A send awaits its admission commit, so its pace is the runner's storage latency:
 * `churn-bounded-tracks`'s sends averaged 328 to 648 ms an iteration on GitHub runners (runs 45009025510 to
 * 45068154152) and 1,326 ms on run 45258793437, whose runner read storage at 4 ms an operation.
 */
const BUFFERED_SEND_ITERATION_CEILING_MS = 2_000;
/** The slowest send iteration a GitHub runner showed (run 45258793437, above). */
const SLOWEST_SEND_ITERATION_MS = 1_326;
const BUFFERED_TRACK_LIFETIME = 'the buffered track\'s lifetime';
const HELD_SEQ = 2;
/** Over `ws` the WS server buffers the track, and it gives no gap up on a track that delivered something: 64. */
const WS_BUFFERED_COUNT = 64;
/** Seq 2's own steps once the buffered sends are done: its release, its admission at the receiver, and its hand-on. */
const HELD_SEQ_STEPS = 3;
const MIN_RTC_BUFFERED_COUNT = 3;
/**
 * Over `rtc` the receiver, a browser session, gives a gap up when its last renewal timer ends unanswered, at the
 * earliest the sum of its renewal intervals after the gap opens (D1109). The gap opens at seq 3's arrival, so every
 * later buffered send and seq 2's three steps must fit inside that time, each charged the slowest send iteration a
 * runner showed: three fit, since two later sends and seq 2's steps take 6,630 of the 7,000 ms. Fewer than three would
 * prove no drain, so the cell refuses to be made.
 */
const RTC_BUFFERED_COUNT = computeRtcBufferedCount();
/** The receiver counts the track once the sender cued that seq 2 is released and admitted. */
const RELEASED_CUE = `released-${HELD_SEQ}`;
/** A count above zero starts with a digit from 1 to 9, and `promoted` is the last key `effect-drain` emits. */
const NONZERO_LEADING_DIGITS = 9;

/**
 * D190: seq 2 arrives after the buffered sends of one ordering key, and the receiver delivers every one: seq 3 to 66
 * over `ws`, and over `rtc` only as many as fit before a browser session would give seq 2 up, seq 3 to 5 (D1109); a
 * unit test proves the 64-message hand-on drain at a session. The sender's head only
 * moves forward, so the sends leave in order and the transport reorders them: seq 1 opens the receiver's track, seq 2
 * is held by its message id, seq 3 to 66 pass, then seq 2 is released. A receiver with no position enters a recorded
 * track at its first copy, so seq 1 goes first: an entry at seq 3 would leave seq 2 below it. The sends ask for no
 * receipt: the receiver cannot acknowledge seq 3 to 66 before seq 2 arrives, so a receipted send would wait out its
 * ACK retries one after the other. They are bare, without an admission observation each, and paced. Over `rtc` the
 * receiver is the hop that buffered them, so one of its inbound batches states a buffered release it ran by
 * hand-on. The cell runs over both carriers: over `ws` the server NACKs the gap at each later frame's arrival, and
 * every report of the held seq 2 is the same gap, so the sender's one retransmit is charged once and the hold's
 * release delivers it (D573). Over `ws` the server is the hop that buffers the track and releases it when seq 2
 * arrives, so the receiver reads the arrivals and the promotion observation is the RTC receiver's.
 */
export const bufferedTrackDrains: AlmConformanceScenarioDefinition = {
    scenarioId: 'buffered-track-drains',
    scenarioKey: 'buffered-track-drains',
    tags: FULL_TAGS,
    carriers: ['ws', 'rtc'],
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    hopOrdering: HOP_ORDERED,
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toRecipeRunExtensionMs: computeReleasedCueWaitMs,
    toSenderCommands: toBufferedSenderCommands,
    toRecipientCommands: (receiver) => [
        ...toCueListenCommands(toCueStep(receiver)),
        { ...toCueWait(toCueStep(receiver), RELEASED_CUE), timeoutMs: computeReleasedCueWaitMs(receiver) },
        toReceivedCommand({ ...receiver, index: 1, count: toBufferedSeqs(receiver).length + 2, absent: false }),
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
        ...toHeldSendCommands({ ...sender, index: HELD_SEQ }, [{ ...toTrackSend(sender, HELD_SEQ), ttlMs }]),
        {
            kind: 'loop',
            commandId: toCommandId(sender, 'buffered-sends'),
            count: 1,
            timeoutMs: computeBufferedSendsBudgetMs(sender),
            commands: toBufferedSeqs(sender).flatMap((seq) => [
                { ...toTrackSend(sender, seq), ttlMs },
                toPauseCommand(sender, `pause-${seq}`, FAIRNESS_SEND_INTERVAL_MS)
            ])
        },
        ...toReleaseCommands(sender)
    ];
}

/** Seq 2 leaves once the buffered sends are done, and its admission is observed. */
function toReleaseCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toHeldMessageFaultCommands({ ...sender, index: HELD_SEQ }, `release-message-${HELD_SEQ}`, 0),
        ...toAdmissionCommands({ ...sender, index: HELD_SEQ })
    ];
}

/**
 * Every send's lifetime. Seq 2 is the earliest send still live at the drain: it must outlive the held block that
 * carries its own send, with the faults that move its hold from the type to its message id, the buffered sends' loop,
 * its release and admission, the cue, and the receiver's count, which opens at the cue; the count's window is a
 * verdict's. The block's fault before seq 2's send adds its own budget, which only lengthens the lifetime.
 */
function computeBufferedTrackTtlMs(sender: AlmConformanceStepInput): number {
    const heldBlockMs = computeCommandsTimeoutMs(
        toHeldSendCommands({ ...sender, index: HELD_SEQ }, [toTrackSend(sender, HELD_SEQ)]),
        BUFFERED_TRACK_LIFETIME
    );
    const afterLoopMs = computeCommandsTimeoutMs([
        ...toReleaseCommands(sender),
        ...toReleasedCueCommands(sender)
    ], BUFFERED_TRACK_LIFETIME);
    return heldBlockMs + computeBufferedSendsBudgetMs(sender) + afterLoopMs +
        toVerdictTimeoutMs(sender.input.deadlineMs);
}

/**
 * The sequences that arrive ahead of seq 2, from 3, so seq 2's arrival releases them all at once. A loop cannot name
 * them: its index counts from 0 with no offset, a sequence is a number a loop does not substitute, and an outer loop
 * fixes an inner loop's index before it runs. So each is a literal send with a pause after it, and one iteration of a
 * loop holds them all, so they share one budget.
 */
function toBufferedSeqs(step: AlmConformanceStepInput): readonly number[] {
    const count = step.input.carrier === 'rtc' ? RTC_BUFFERED_COUNT : WS_BUFFERED_COUNT;
    return Array.from({ length: count }, (_, offset) => offset + HELD_SEQ + 1);
}

function computeBufferedSendsBudgetMs(step: AlmConformanceStepInput): number {
    return toBufferedSeqs(step).length * BUFFERED_SEND_ITERATION_CEILING_MS;
}

function computeRtcBufferedCount(): number {
    const giveUpMs = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.reduce((sum, intervalMs) => sum + intervalMs, 0);
    const count = 1 + Math.floor((giveUpMs - HELD_SEQ_STEPS * SLOWEST_SEND_ITERATION_MS) / SLOWEST_SEND_ITERATION_MS);
    if (count < MIN_RTC_BUFFERED_COUNT) {
        throw new Error(
            `buffered-track-drains fits ${count} buffered sends over rtc, fewer than ${MIN_RTC_BUFFERED_COUNT}.`
        );
    }
    return count;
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
