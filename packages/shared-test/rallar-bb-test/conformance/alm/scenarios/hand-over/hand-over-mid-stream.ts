import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toRtcHeldMessageFaultCommands, toRtcHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
import { toOrderedSendCommands, toReachedCommands } from '../../alm-conformance-ordering-commands.ts';
import {
    SMOKE_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toSequences } from '../fault-streams/ordered-stream.ts';
import {
    HAND_OVER_SEND_OPTIONS,
    toHandedOverToWsAssertions,
    toInOrderOnceRecipientCommands
} from './hand-over-commands.ts';

const STREAM_LENGTH = 10;
/** The sends whose RTC frames the sender drops, each of which hands over to WS; every other send stays on RTC. */
const HANDED_OVER_SEQS = [4, 5, 6] as const;
const LAST_BEFORE_HAND_OVER = HANDED_OVER_SEQS[0] - 1;
const FIRST_AFTER_HAND_OVER = HANDED_OVER_SEQS[HANDED_OVER_SEQS.length - 1] + 1;

/**
 * One ordering track spans the hand-over (B3): ten ordered, receipted, durable sends, of which the sender's RTC leg
 * drops 4 to 6 alone, so each hands over to WS after its third `not-ready` attempt while 7 to 10 stay on RTC. Both
 * recipients read 1 to 10 in order, each once, with no omission, stale copy or refused entry, and every handle reads
 * `acknowledged`.
 */
export const handOverMidStream: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-mid-stream',
    scenarioKey: 'hand-over-mid-stream',
    tags: SMOKE_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver', 'recipient-b'],
    laneFamily: 'three-agent',
    toSenderCommands: toMidStreamSenderCommands,
    toRecipientCommands: (recipient) => toInOrderOnceRecipientCommands(recipient, STREAM_LENGTH)
};

/**
 * Send 3 is acknowledged before the hold of the cell's type arms, so the hold meets no frame of 1 to 3, whose three
 * `not-ready` attempts would hand it over too; one hold covers sends 4 to 6, and 7 to 10 leave after its release.
 */
function toMidStreamSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) => toOrderedSendCommands(sender, seq, HAND_OVER_SEND_OPTIONS);
    const reachedLater = [
        ...toSequences(1, LAST_BEFORE_HAND_OVER - 1),
        ...toSequences(LAST_BEFORE_HAND_OVER + 1, STREAM_LENGTH)
    ];
    return [
        ...toSequences(1, LAST_BEFORE_HAND_OVER).flatMap(toSend),
        ...toReachedCommands({ ...sender, index: LAST_BEFORE_HAND_OVER }),
        ...toRtcHeldSendCommands(sender, HANDED_OVER_SEQS, toSend),
        ...toSequences(FIRST_AFTER_HAND_OVER, STREAM_LENGTH).flatMap(toSend),
        ...reachedLater.flatMap((seq) => toReachedCommands({ ...sender, index: seq })),
        ...HANDED_OVER_SEQS.flatMap((seq) => toHandedOverToWsAssertions({ ...sender, index: seq })),
        ...HANDED_OVER_SEQS.flatMap((seq) =>
            toRtcHeldMessageFaultCommands({ ...sender, index: seq }, `release-message-${seq}`, 0)
        )
    ];
}
