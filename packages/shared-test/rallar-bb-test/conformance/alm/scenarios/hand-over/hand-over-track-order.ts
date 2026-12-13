import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toBackpressureFaultCommand, toRtcHeldSends } from '../../alm-conformance-fault-commands.ts';
import {
    toOrderedSendCommand,
    toOrderedSendCommands,
    toReachedCommands
} from '../../alm-conformance-ordering-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import {
    HAND_OVER_SEND_OPTIONS,
    toCongestedAtAdmissionAssertions,
    toHandedOverLegAssertions,
    toHandedOverToWsAssertions,
    toInOrderOnceRecipientCommands
} from './hand-over-commands.ts';

const TRACK_LENGTH = 3;
/** The send still live on RTC when the next one reaches WS. */
const LIVE_SEQ = 2;
/** The send refused `congested` at RTC admission, which goes to WS at once. */
const CONGESTED_SEQ = 3;

/**
 * A track hands over to WS in order (ruling 9, track-level hand-over). Send 1 hands over, so the server is on the track
 * at 1. The RTC leg of send 2 is held, so send 2 stays live on RTC until its third `not-ready` attempt hands it over. The
 * RTC leg is held at its watermark before send 3, a best-effort send, so RTC refuses send 3 `congested` at admission and
 * it goes to WS at once, while send 2 is still live on RTC. The receiver reads 1, 2, 3 in order, each once, with no
 * omission, stale copy or refused entry, and every handle reads `acknowledged`.
 *
 * Send 2's hand-over is asserted by its legs alone: the reason it reads changes once the product hands a track's lower
 * live sequences over first. Send 3 was refused at admission, which writes the refused RTC row, not a `carrierFallback`.
 */
export const handOverTrackOrder: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-track-order',
    scenarioKey: 'hand-over-track-order',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    hopOrdering: HOP_ORDERED,
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toSenderCommands: toTrackOrderSenderCommands,
    toRecipientCommands: (receiver) => toInOrderOnceRecipientCommands(receiver, TRACK_LENGTH)
};

/**
 * Send 2 is sent bare and the RTC hold of the cell's type stays armed until send 3 is admitted, so as few commands as
 * possible separate send 2's first attempt from send 3's admission: send 2 hands over three `not-ready` attempts after
 * its first, 50 ms apart.
 */
function toTrackOrderSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) => toOrderedSendCommands(sender, seq, HAND_OVER_SEND_OPTIONS);
    const opening = toRtcHeldSends(sender, [1], toSend);
    const overtaken = toRtcHeldSends(sender, [LIVE_SEQ, CONGESTED_SEQ], (seq) =>
        seq === LIVE_SEQ
            ? [toOrderedSendCommand(sender, seq, HAND_OVER_SEND_OPTIONS)]
            : [
                toBackpressureFaultCommand(sender, 'hold-backpressure', 'until-cleared'),
                toOrderedSendCommand(sender, seq, { ...HAND_OVER_SEND_OPTIONS, reliability: 'best-effort' })
            ]);
    return [
        ...opening.held,
        ...toReachedCommands({ ...sender, index: 1 }),
        ...overtaken.held,
        ...[LIVE_SEQ, CONGESTED_SEQ].flatMap((seq) => toReachedCommands({ ...sender, index: seq })),
        ...toHandedOverToWsAssertions({ ...sender, index: 1 }),
        ...toHandedOverLegAssertions({ ...sender, index: LIVE_SEQ }),
        ...toCongestedAtAdmissionAssertions({ ...sender, index: CONGESTED_SEQ }),
        toBackpressureFaultCommand(sender, 'release-backpressure', 0),
        ...opening.release,
        ...overtaken.release
    ];
}
