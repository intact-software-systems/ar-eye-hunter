import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toRtcHeldSends } from '../../alm-conformance-fault-commands.ts';
import { toOrderedSendCommands, toReachedCommands } from '../../alm-conformance-ordering-commands.ts';
import {
    SMOKE_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import { toSequences } from '../fault-streams/ordered-stream.ts';
import {
    HAND_OVER_SEND_OPTIONS,
    toHandedOverToWsAssertions,
    toHandedOverWithTrackAssertions,
    toInOrderOnceRecipientCommands
} from './hand-over-commands.ts';

const STREAM_LENGTH = 10;
/** The send that opens the track on WS, so the server is on the track before the RTC sends that follow it. */
const OPENING_HAND_OVER = [1] as const;
/** The sends handed over mid-stream, after RTC carried 2 and 3; 7 to 10 stay on RTC. */
const MID_STREAM_HAND_OVERS = [4, 5, 6] as const;
/** The held sends below the highest one: a higher one's hand-over may take them first, as `track-order`. */
const TAKEABLE_SEQS = MID_STREAM_HAND_OVERS.slice(0, -1);
/** The sends nothing higher on the track reaches WS before: each hands over on its own `not-ready` attempts. */
const SELF_TRIGGERED_SEQS = [...OPENING_HAND_OVER, MID_STREAM_HAND_OVERS[MID_STREAM_HAND_OVERS.length - 1]];
const LAST_BEFORE_MID_STREAM = MID_STREAM_HAND_OVERS[0] - 1;
const FIRST_AFTER_MID_STREAM = MID_STREAM_HAND_OVERS[MID_STREAM_HAND_OVERS.length - 1] + 1;

/**
 * One ordering track spans the hand-over (B3): ten ordered, receipted, durable sends. The sender's RTC leg drops send 1,
 * which hands over to WS, so the server enters the track at 1; RTC carries 2 and 3; the RTC leg then drops 4 to 6, each
 * of which hands over to WS after its third `not-ready` attempt, while 7 to 10 stay on RTC. The server, on the track at
 * 1, meets 4 behind the 2 and 3 it never saw. Both recipients read 1 to 10 in order, each once, with no omission, stale
 * copy or refused entry, and every handle reads `acknowledged`.
 *
 * Whichever of 4 to 6 reaches its third attempt first hands the lower ones still watched over before it, as
 * `track-order` (ruling 9), and each leg retries on its own schedule: 4 and 5 read either reason, 1 and 6 `not-ready`.
 */
export const handOverMidStream: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-mid-stream',
    scenarioKey: 'hand-over-mid-stream',
    tags: SMOKE_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver', 'recipient-b'],
    laneFamily: 'three-agent',
    hopOrdering: HOP_ORDERED,
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toSenderCommands: toMidStreamSenderCommands,
    toRecipientCommands: (recipient) => toInOrderOnceRecipientCommands(recipient, STREAM_LENGTH)
};

/**
 * Send 3 is acknowledged before the second hold of the cell's type arms, so that hold meets no frame of 1 to 3, whose
 * three `not-ready` attempts would hand it over too; one hold covers sends 4 to 6, and 7 to 10 leave after its release.
 */
function toMidStreamSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) => toOrderedSendCommands(sender, seq, HAND_OVER_SEND_OPTIONS);
    const opening = toRtcHeldSends(sender, OPENING_HAND_OVER, toSend);
    const midStream = toRtcHeldSends(sender, MID_STREAM_HAND_OVERS, toSend);
    const reachedLater = toSequences(1, STREAM_LENGTH).filter((seq) => seq !== LAST_BEFORE_MID_STREAM);
    return [
        ...opening.held,
        ...toSequences(OPENING_HAND_OVER[0] + 1, LAST_BEFORE_MID_STREAM).flatMap(toSend),
        ...toReachedCommands({ ...sender, index: LAST_BEFORE_MID_STREAM }),
        ...midStream.held,
        ...toSequences(FIRST_AFTER_MID_STREAM, STREAM_LENGTH).flatMap(toSend),
        ...reachedLater.flatMap((seq) => toReachedCommands({ ...sender, index: seq })),
        ...SELF_TRIGGERED_SEQS.flatMap((seq) => toHandedOverToWsAssertions({ ...sender, index: seq })),
        ...TAKEABLE_SEQS.flatMap((seq) => toHandedOverWithTrackAssertions({ ...sender, index: seq })),
        ...opening.release,
        ...midStream.release
    ];
}
