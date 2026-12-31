import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS } from '../../alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_RTC_ALONE_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toOrderingPositionWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toHeldMessageFaultCommands, toHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
import { toObserveCommand } from '../../alm-conformance-message-commands.ts';
import { toOrderedSendCommands, toOrderingKey } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { toGapNackWait } from '../../alm-conformance-repair-waits.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toToldSkipWait } from '../../cell/alm-cell-told-skip-waits.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';

/**
 * The bounded hold: a fresh receiver that opened a track at its start, because the copy's record owed it the start,
 * does not hold it for ever when the first send never comes. Send 1 is held at the sender until the receiver has
 * entered: the receiver asks the gap and asks again, and 7 to 10.5 s after the gap it gives it up (the wait ruled
 * on 2026-12-17), delivers 2 and 3 in order and tells its app the conversation started at 2: a page that passed
 * nothing yet tells `started-here` for 1, never `gave-up` (ruled 2026-12-17, "Starts here"). Send 1, released after
 * the skip, is refused as before the entry and never delivered, and its handle ends `failed`. Over `rtc` alone: over
 * `ws` the WS server hop orders the track by another rule.
 */
export const lostStreamStartBounded: AlmConformanceScenarioDefinition = {
    scenarioId: 'lost-stream-start-bounded',
    scenarioKey: 'lost-stream-start-bounded',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_RTC_ALONE_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toSenderCommands: toBoundedSenderCommands,
    toRecipientCommands: toBoundedReceiverCommands
};

/**
 * The sender listens for the receiver's cue as its arming run, then holds send 1 by its message id and sends 2 and 3.
 * The release waits for the receiver's cue, which follows its entry, so no frame of send 1 can reach it before.
 */
function toBoundedSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const first = { ...sender, index: 1 };
    const cue = toCueStep(sender);
    return [
        ...toCueListenCommands(cue),
        ...toHeldSendCommands(first, toOrderedSendCommands(sender, 1, { ack: 'receiver' })),
        ...toOrderedSendCommands(sender, 2, { ack: 'receiver' }),
        ...toOrderedSendCommands(sender, 3, { ack: 'receiver' }),
        toGapNackWait({ step: sender, name: 'gap-nack', orderingKey: toOrderingKey(sender), absent: false }),
        toCueWait(cue, 'entered'),
        ...toHeldMessageFaultCommands(first, 'release-message-1', 0),
        toObserveCommand({ ...first, state: 'failed', budgetMs: NON_EXPIRING_SEND_TIMEOUT_MS })
    ];
}

/**
 * The skip of 1, told as the conversation's start, then 2 and 3 in order. A session's skip states no
 * `ordering-position`, so the told skip is the entry's only witness. Only the lane runs this cell, and the lane records
 * track breaks: the hosted entries withhold it (D669), and a run that recorded none would fail the wait, not pass
 * without it. The cue follows the arrivals, so the absence of a third arrival covers the released send 1, which is
 * refused as before the entry. One sender holds the cell's track, so the ordering key alone names it.
 */
function toBoundedReceiverCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const track = toOrderingKey(receiver);
    return [
        toToldSkipWait(receiver, { fromSeq: 1, throughSeq: 1, reason: 'started-here' }),
        toReceivedCommand({ ...receiver, index: 2, count: 2, absent: false, ascendingBy: 'seq' }),
        ...toCueSendCommands(toCueStep(receiver), 'entered'),
        toReceivedCommand({ ...receiver, index: 3, count: 3, absent: true }),
        toOrderingPositionWait(receiver, { name: 'before-entry-1', status: 'before-entry', priorSeq: 0, track })
    ];
}
