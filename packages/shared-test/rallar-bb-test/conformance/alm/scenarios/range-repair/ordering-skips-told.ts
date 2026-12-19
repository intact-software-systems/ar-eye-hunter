import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_RTC_ALONE_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toVerdictTimeoutMs } from '../../alm-conformance-diagnostic-waits.ts';
import { toHeldMessageFaultCommands, toHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
import { toOrderedSendCommands } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { isAlmToldSkipRecorded, toToldSkipWait } from '../../alm-conformance-told-skip-waits.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';

const DELIVERED_CUE = 'delivered-1';
const SKIPPED_CUE = 'skipped-2-3';
/** The latest a session gives a gap up after it opens: every interval of its asks at the most stretch a page draws. */
const LATEST_GIVE_UP_MS =
    AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.reduce((sum, intervalMs) => sum + intervalMs, 0) *
    AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;
/**
 * The third send's lifetime ends while the receiver holds it behind the gap, 3 s before the earliest give-up (7 s);
 * its rows last one 10 s work claim longer, 3.5 s past the latest give-up (10.5 s), so the give-up still finds the copy
 * and its delivery refuses it as expired rather than losing it.
 */
const EXPIRING_THIRD_TTL_MS = 4_000;

/**
 * A browser session tells its app every message it skips, in its place among the deliveries (plan slice 2, task 6).
 * The sender's second send is held by its message id for good, so nothing repairs the gap the third reveals. The third
 * states a lifetime of 4 s, the fourth the default. The receiver delivers the first, holds the third and fourth behind
 * the gap and asks for the second; 7 to 10.5 s after the gap it gives it up (the wait ruled on 2026-12-17) and tells
 * `gave-up` for 2, then finds the third past its lifetime and tells `held-message-expired` for 3, then delivers the
 * fourth. So its app reads 1 and 4 in order and nothing more; where the lane records track breaks it was told both
 * skips. The gap opens only once the receiver cued that it delivered the first: a page that passed nothing yet would
 * tell `started-here` instead (`lost-stream-start-bounded` proves that). The second is released only once the receiver
 * cued that it delivered the fourth, so its late copy is refused below the receiver's position. Over `rtc` alone: over `ws` the WS server
 * orders the track and keeps the gap open, unchanged by this slice.
 */
export const orderingSkipsTold: AlmConformanceScenarioDefinition = {
    scenarioId: 'ordering-skips-told',
    scenarioKey: 'ordering-skips-told',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_RTC_ALONE_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toSenderCommands: toSkipsToldSenderCommands,
    toRecipientCommands: toSkipsToldReceiverCommands
};

function toSkipsToldSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(sender);
    const second = { ...sender, index: 2 };
    return [
        ...toCueListenCommands(cue),
        ...toOrderedSendCommands(sender, 1),
        toCueWait(cue, DELIVERED_CUE),
        ...toHeldSendCommands(second, toOrderedSendCommands(sender, 2)),
        ...toOrderedSendCommands(sender, 3, { ttlMs: EXPIRING_THIRD_TTL_MS }),
        ...toOrderedSendCommands(sender, 4),
        { ...toCueWait(cue, SKIPPED_CUE), timeoutMs: computeSkippedCueWaitMs(sender) },
        ...toHeldMessageFaultCommands(second, 'release-message-2', 0)
    ];
}

/** The receiver cues once the latest give-up passed and the fourth arrived, after its own arrival waits. */
function computeSkippedCueWaitMs(step: AlmConformanceStepInput): number {
    return LATEST_GIVE_UP_MS + toVerdictTimeoutMs(step.input.deadlineMs);
}

/**
 * The fourth follows the first once the give-up and the expiry were told, so the second arrival waits past the latest
 * give-up; the absence of a third arrival, after the cue that releases the second, covers the expired third and the
 * late second.
 */
function toSkipsToldReceiverCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toReceivedCommand({ ...receiver, index: 1, count: 1, absent: false }),
        ...toCueSendCommands(toCueStep(receiver), DELIVERED_CUE),
        ...(isAlmToldSkipRecorded(receiver)
            ? [
                toToldSkipWait(receiver, { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }),
                toToldSkipWait(receiver, { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' })
            ]
            : []),
        toReceivedCommand({
            ...receiver,
            index: 2,
            count: 2,
            absent: false,
            ascendingBy: 'seq',
            durablePathBudgetMs: LATEST_GIVE_UP_MS
        }),
        ...toCueSendCommands(toCueStep(receiver), SKIPPED_CUE),
        toReceivedCommand({ ...receiver, index: 3, count: 3, absent: true })
    ];
}
