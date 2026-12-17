import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS } from '../../alm-conformance-budgets.ts';
import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toSentMsgIdReference
} from '../../alm-conformance-diagnostic-waits.ts';
import { toRtcHeldSends } from '../../alm-conformance-fault-commands.ts';
import {
    toObserveCommand,
    toResultAssertion,
    type AlmConformanceVerdictFact
} from '../../alm-conformance-message-commands.ts';
import {
    toHeldGapCommands,
    toOrderedSendCommands,
    toOrderingKey,
    toReachedCommands,
    type AlmConformanceOrderedSendOptions
} from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES, type AlmConformanceRole } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import { HAND_OVER_SEND_OPTIONS, toInOrderOnceRecipientCommands } from '../hand-over/hand-over-commands.ts';
import { toCueStep } from '../receipted-audience.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from '../topic-subscription/topic-subscription-publications.ts';

const ONE_REPAIR: AlmConformanceOrderedSendOptions = { maxRepairs: 1 };

/** The carriers on which each receiver orders the track itself, as a browser session, and so gives the second up. */
const GIVE_UP_CARRIERS: readonly AlmConformanceCarrier[] = ['rtc'];

/** The strategy's sends: the same budget, receipted, so the handle states its hand-over on its receipt. */
const HANDED_OVER_SEND: AlmConformanceOrderedSendOptions = { ...HAND_OVER_SEND_OPTIONS, ...ONE_REPAIR };

/** What the held second send comes to on each carrier once a requester's budget is spent, as the matrix states it. */
const EXHAUSTED_CELLS = ALM_CARRIER_MATRIX['repair-budget-exhausted'].cells;

/**
 * A repair budget that runs out ends on the handle: every send states a budget of one retransmit per requester, the
 * sender's second frame stays held through every retransmission, and the hop that orders the track reports the gap once
 * the third frame arrives. Over `rtc` each receiver orders the track itself, so there are two requesters; over `ws` the
 * server orders it and is the one requester. A requester's first report spends its one retransmit; the range stays
 * missing, so the requester renews it 1 to 1.5 s later, and that renewal, its request numbered 2, finds its budget
 * spent: the sender settles the second frame `skipped` with reason `repair-exhausted`, and the settlement ends the
 * message, so no repair of it commits in the window after its handle read `failed`. Over `ws` both receivers deliver
 * the first send only: the server, which delivers no frame of a track past a sequence it still waits for, holds the
 * third and fourth behind it. Over `rtc` each receiver is a browser session, which gives the second up when its last
 * renewal timer ends unanswered, 7 to 10.5 s after the gap, states the skip and delivers the third and fourth in order
 * (D1109); the matrix still reads the second undelivered.
 *
 * Over `rtc-with-ws-fallback` the held frame never reaches the RTC repair: its run of `not-ready` attempts hands it to
 * WS (D56), and a frame held on WS as well reads `submitted` to its deadline, as a `ws` send does
 * (`handed-over-send-held-on-ws.test.ts`). So the cell holds the second frame on its RTC leg alone, and the matrix's
 * outcome there is the hand-over: the WS copy closes the gap, and both receivers read the four sends in order, once.
 */
export const repairExhausted: AlmConformanceScenarioDefinition = {
    scenarioId: 'repair-exhausted',
    scenarioKey: 'repair-exhausted',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('repair-exhausted'),
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    hopOrdering: { skipsOn: GIVE_UP_CARRIERS },
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toSenderCommands: (sender) =>
        EXHAUSTED_CELLS[sender.input.carrier].outcome.kind === 'handed-to-ws'
            ? toHandedOverSenderCommands(sender)
            : toRepairExhaustedSenderCommands(sender),
    toRecipientCommands: (recipient) =>
        EXHAUSTED_CELLS[recipient.input.carrier].outcome.kind === 'handed-to-ws'
            ? toHandedOverRecipientCommands(recipient)
            : toRepairExhaustedRecipientCommands(recipient)
};

/**
 * Each requester reports the gap again once the fourth frame arrives. That report repeats its requester's first
 * request number and charges nothing (D573), so the exhausting request is a renewal. The hold is never released: a
 * late second frame would reach a receiver inside its absence window. The gap is opened only once both receivers
 * delivered the first frame: a receiver whose first frame is the third enters the track there, reads the first as
 * before its entry and never reports the gap (D630), and its channel reads the third and fourth.
 */
function toRepairExhaustedSenderCommands(
    sender: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(sender);
    const observation = 'observe-failed-2';
    const failure = toExhaustedFailureFields(sender.input.carrier);
    return [
        ...toCueListenCommands(cue),
        ...toOrderedSendCommands(sender, 1, ONE_REPAIR),
        ...sender.roles.filter((role) => role !== 'sender').map((role) => toCueWait(cue, toDeliveredCue(role))),
        ...toHeldGapCommands(sender, ONE_REPAIR),
        ...toOrderedSendCommands(sender, 4, ONE_REPAIR),
        toObserveCommand({ ...sender, index: 2, state: 'failed', budgetMs: NON_EXPIRING_SEND_TIMEOUT_MS }),
        ...failure.map(([field, expected]) =>
            toResultAssertion({
                step: sender,
                name: `assert-${expected}-2`,
                resultName: observation,
                field,
                operator: 'equals',
                expected
            })
        ),
        toNoRepairCommitAfterFailedWait(sender)
    ];
}

/**
 * The failure the held second send's handle ends with over `carrier`, field by field. The scenario runs only over a
 * carrier whose cell names it as a lane proof, and each such cell states that failure.
 */
function toExhaustedFailureFields(carrier: AlmConformanceCarrier): readonly (readonly [string, string])[] {
    const { outcome } = EXHAUSTED_CELLS[carrier];
    if (outcome.kind !== 'undelivered') {
        throw new Error(`repair-exhausted has no failure to assert over ${carrier}: its cell states ${outcome.kind}.`);
    }
    return [['failure.kind', outcome.failure.kind], ['failure.reason', outcome.failure.reason]];
}

/**
 * The settlement ends the message: no repair dispatch of the second send commits in the window after its handle read
 * `failed`. The exhausting request's own commit, which ends the message, is stated before the handle reads `failed`,
 * so the wait starts its history at its own first event, after both. The lane reads the commit, not the frame: whether
 * a frame left the page is not in the snapshot.
 */
function toNoRepairCommitAfterFailedWait(sender: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    const step = { ...sender, index: 2 };
    const wait = toDiagnosticWait({
        step,
        name: 'no-repair-commit-after-failed-2',
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        absent: true,
        contains: `"msgId":"${toSentMsgIdReference(step)}"`,
        payloadFields: { 'data.kind': 'commit-phases', 'data.origin': 'repair', 'data.commitOutcome': 'committed' }
    });
    return { ...wait, match: { ...wait.match, sinceCommandIdPrefix: wait.commandId } };
}

/**
 * A receiver's first arrival is the first frame, since nothing later is sent before its cue. Over `ws` only absence
 * follows. A receiver that gives the second up states the skip, then reads the third and fourth after the first, in
 * order, and no fourth arrival: the held second is never released, and a late copy would be dropped.
 */
function toRepairExhaustedRecipientCommands(
    recipient: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    const delivered = [
        toReceivedCommand({ ...recipient, index: 1, count: 1, absent: false }),
        ...toCueSendCommands(toCueStep(recipient), toDeliveredCue(recipient.role))
    ];
    if (!GIVE_UP_CARRIERS.includes(recipient.input.carrier)) {
        return [...delivered, toReceivedCommand({ ...recipient, index: 2, count: 2, absent: true })];
    }
    return [
        ...delivered,
        toGaveUpSecondWait(recipient),
        toReceivedCommand({ ...recipient, index: 3, count: 3, absent: false, ascendingBy: 'seq' }),
        toReceivedCommand({ ...recipient, index: 4, count: 4, absent: true })
    ];
}

/**
 * The receiver's `ordering-skip` of the second alone, given up. One sender holds the cell's track, so the ordering key
 * names it, and the skip's sequences and reason are matched whatever their key order.
 */
function toGaveUpSecondWait(recipient: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return toDiagnosticWait({
        step: recipient,
        name: 'gave-up-2',
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"trackKey":"${toOrderingKey(recipient)}:`,
        payloadFields: {
            'data.kind': 'ordering-skip',
            'data.fromSeq': 2,
            'data.throughSeq': 2,
            'data.reason': 'gave-up'
        }
    });
}

/**
 * The second send is held on its RTC leg alone while the first, third and fourth stay on RTC: its third `not-ready`
 * attempt hands it to WS (D56), whose copy closes the gap. Its handle reads `acknowledged`, the hand-over on its
 * evidence as the matrix states it; the hold is lifted only after that, so no RTC copy of it ever leaves.
 */
function toHandedOverSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(sender);
    const toSend = (index: number) => toOrderedSendCommands(sender, index, HANDED_OVER_SEND);
    const second = toRtcHeldSends(sender, [2], toSend);
    return [
        ...toCueListenCommands(cue),
        ...toSend(1),
        ...sender.roles.filter((role) => role !== 'sender').map((role) => toCueWait(cue, toDeliveredCue(role))),
        ...second.held,
        ...toSend(3),
        ...toSend(4),
        ...toReachedCommands({ ...sender, index: 2 }),
        ...toExhaustedHandOverFacts(sender.input.carrier).map(([name, field, operator, expected]) =>
            toResultAssertion({
                step: sender,
                name: `assert-${name}-2`,
                resultName: 'observe-acknowledged-2',
                field,
                operator,
                expected
            })
        ),
        ...second.release
    ];
}

/** The hand-over the held second send's handle states over `carrier`, as its cell states it. */
function toExhaustedHandOverFacts(carrier: AlmConformanceCarrier): readonly AlmConformanceVerdictFact[] {
    const { outcome } = EXHAUSTED_CELLS[carrier];
    if (outcome.kind !== 'handed-to-ws' || outcome.at !== 'after-admission') {
        throw new Error(
            `repair-exhausted hands nothing over after admission over ${carrier}: its cell states ${outcome.kind}.`
        );
    }
    return toAlmCarrierOutcomeFacts(outcome);
}

/** The first arrival is the first send, before the gap opens; then the four, in order and once. */
function toHandedOverRecipientCommands(recipient: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toReceivedCommand({ ...recipient, index: 1, count: 1, absent: false }),
        ...toCueSendCommands(toCueStep(recipient), toDeliveredCue(recipient.role)),
        ...toInOrderOnceRecipientCommands(recipient, 4)
    ];
}

function toDeliveredCue(role: AlmConformanceRole): string {
    return `${role}-delivered-1`;
}
