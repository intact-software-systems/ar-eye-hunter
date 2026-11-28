import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_CARRIERS } from '../../alm-conformance-carriers.ts';
import { ALM_INBOUND_DIAGNOSTICS_TOPIC, toDiagnosticWait } from '../../alm-conformance-diagnostic-waits.ts';
import {
    toAdmissionCommands,
    toResultAssertion,
    toSendCommand
} from '../../alm-conformance-message-commands.ts';
import { toPayloadWait, toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toScenarioTypeId } from '../../alm-conformance-step-identities.ts';
import { toSettledStateCommands } from '../../to-settled-state-commands.ts';
import { STREAM_SENDS, toSequences } from '../fault-streams/ordered-stream.ts';
import { toLossDroppedAssertion, toSeededLossCommand } from '../fault-streams/seeded-loss-stream.ts';
import { toEdgeOrderSendCommands } from './edge-order-commands.ts';

/** A gap the receiver states for its sender's reason, from `fromPosition` (any, when absent) to `reachesPosition` or past it. */
interface EdgeOrderGapReach {
    readonly name: string;
    readonly fromPosition: number | undefined;
    readonly reachesPosition: number;
}

/**
 * The runs of sends the seeded loss of `seeded-loss-stream` takes over `ws`. A lost frame is gone there, so each send
 * is one frame and one draw, and the seed fixes which of sends 2 to 19 are lost, whatever the timing of a run. Sends 1
 * and 20 leave outside the loss.
 */
const WS_LOST_SEND_RUNS: ReadonlyArray<readonly [from: number, to: number]> = [[2, 3], [9, 9], [13, 13], [16, 16]];

/** The seed's lost sends over `ws`, one by one. */
const WS_LOST_SENDS = WS_LOST_SEND_RUNS.flatMap(([from, to]) => toSequences(from, to));

const WS_ARRIVING_SENDS = STREAM_SENDS - WS_LOST_SENDS.length;

/** Send 1 is acknowledged before the loss and send 20 leaves after it, so both arrive whatever the loss takes. */
const SENDS_OUTSIDE_THE_LOSS = 2;

/** These absences follow `received-16`'s whole window, so they read a finished history and hold only briefly. */
const CLOSED_STREAM_ABSENCE_MS = 250;

/**
 * An edge-ordered stream of sends nothing retries, under the seeded loss of `seeded-loss-stream`: newest wins. The
 * receiver never waits for a lost send and hands what arrives over in send order.
 *
 * Send 1 alone is receipted, and it is acknowledged before the loss is armed, so it reached the receiver before any
 * later send left: that is what puts the receiver at the stream's start, since a stream of sends nothing retries
 * starts at whichever send reaches the sorter first and reports nothing below it. A later send that reaches the sorter
 * first while send 1 is still in its settle time is held until send 1 arrives or that time ends.
 * Send 20 leaves after the loss is released, so it always arrives and closes the stream's last gap. The release
 * must read at least one dropped frame.
 *
 * The cell runs on every carrier, with the loss on the strategy's first carrier: no receipt notices a lost frame, so
 * `rtc-with-ws-fallback` hands nothing over to the socket. On every carrier the receiver is handed sends 1 and 20,
 * and everything it is handed is in send order, none twice.
 *
 * Over `ws` a lost frame is gone, so the lost sends are the seed's, and the release reads five dropped frames. The
 * WS path may still deliver one sender's sends out of order, and a send that arrives after a later one is dropped as
 * late. So the receiver is not handed all fifteen that arrive at every timing, and where its gaps begin and end
 * follows the arrival order. The cell claims what holds in any order: no lost send is handed over or reaches the
 * sorter, at most fifteen sends are handed over, the first lost run opens a gap at 2, and a gap reaches the last
 * lost send, each for the reason that its sender ended the send. That every arriving send is either handed over or
 * dropped as late is the sorter's own rule, which a recipe cannot count; `alm-edge-order-unretried-evidence.test.ts`
 * replays it against these claims.
 *
 * Over the RTC carriers the page submits a dropped frame again (`AL_SUBMISSION_NOT_READY_RETRY_MS` later), and every
 * attempt is a draw. Which sends are lost, and whether a frame taken up again arrives after later sends (and is dropped
 * as late) or before them, then depends on how fast the sends follow each other, so the cell claims there only what
 * holds at any pace: everything the receiver was handed is in send order, none twice.
 */
export const edgeOrderUnretriedLossStream: AlmConformanceScenarioDefinition = {
    scenarioId: 'edge-order-unretried-loss-stream',
    scenarioKey: 'edge-order-unretried-loss-stream',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    order: 'edge',
    toSenderCommands: toUnretriedLossStreamSenderCommands,
    toRecipientCommands: toNewestWinsReceiverCommands
};

function toUnretriedLossStreamSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toEdgeOrderSendCommands(sender, 1),
        ...toSettledStateCommands({ ...sender, index: 1 }, 'acknowledged'),
        toSeededLossCommand(sender, 'arm'),
        ...toSequences(2, STREAM_SENDS - 1).flatMap((seq) => toUnretriedSendCommands(sender, seq)),
        toSeededLossCommand(sender, 'release'),
        toLossDroppedAssertion(sender),
        ...(sender.input.carrier === 'ws' ? [toSeedDroppedAssertion(sender)] : []),
        ...toUnretriedSendCommands(sender, STREAM_SENDS)
    ];
}

/** Over `ws` the release read exactly the seed's dropped frames, one for each lost send. */
function toSeedDroppedAssertion(sender: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return toResultAssertion({
        step: sender,
        name: 'assert-seed-dropped',
        resultName: 'loss-release',
        field: 'acted.drop',
        operator: 'equals',
        expected: WS_LOST_SENDS.length
    });
}

/**
 * The last send arrived, so everything before it has arrived or was given up. The count is read after it, and judges
 * every copy the page recorded.
 */
function toNewestWinsReceiverCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toHandedOverWait(receiver, 'received-last-send', STREAM_SENDS),
        toHandedOverWait(receiver, 'received-first-send', 1),
        toReceivedCommand({
            ...receiver,
            index: SENDS_OUTSIDE_THE_LOSS,
            count: SENDS_OUTSIDE_THE_LOSS,
            absent: false,
            ascendingBy: 'seq'
        }),
        ...(receiver.input.carrier === 'ws' ? toSeedLostSendCommands(receiver) : [])
    ];
}

/**
 * What holds of the seed's lost sends and of the gaps in any arrival order; each absence follows `received-16`'s
 * window, so it reads a finished history.
 */
function toSeedLostSendCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const [[firstLostFrom, firstLostTo]] = WS_LOST_SEND_RUNS;
    const lastLost = WS_LOST_SENDS[WS_LOST_SENDS.length - 1];
    return [
        toReceivedCommand({ ...receiver, index: WS_ARRIVING_SENDS + 1, count: WS_ARRIVING_SENDS + 1, absent: true }),
        ...WS_LOST_SENDS.flatMap((seq) => [toNotHandedOverWait(receiver, seq), toNoArrivalWait(receiver, seq)]),
        toGapReachingWait(receiver, {
            name: `gap-from-${firstLostFrom}`,
            fromPosition: firstLostFrom,
            reachesPosition: firstLostTo
        }),
        toGapReachingWait(receiver, {
            name: `gap-past-${lastLost}`,
            fromPosition: undefined,
            reachesPosition: lastLost
        })
    ];
}

/** The page was handed send `seq` of the cell's own type. */
function toHandedOverWait(receiver: AlmConformanceStepInput, name: string, seq: number): RallarBlackBoxTestWaitCommand {
    const wait = toPayloadWait({ step: receiver, name, payload: { marker: receiver.scenarioId, seq }, absent: false });
    return { ...wait, match: { ...wait.match, payloadFields: { 'data.typeId': toScenarioTypeId(receiver) } } };
}

function toNotHandedOverWait(receiver: AlmConformanceStepInput, seq: number): RallarBlackBoxTestWaitCommand {
    return {
        ...toHandedOverWait(receiver, `not-handed-${seq}`, seq),
        absent: true,
        timeoutMs: CLOSED_STREAM_ABSENCE_MS
    };
}

/** Send `seq` never reached the sorter: it was not late, held, a duplicate or expired. */
function toNoArrivalWait(receiver: AlmConformanceStepInput, seq: number): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step: receiver,
        name: `no-arrival-${seq}`,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        payloadFields: {
            'data.kind': 'edge-order-arrival',
            'data.typeId': toScenarioTypeId(receiver),
            'data.position': seq
        },
        absent: true,
        historyFrom: 'cell'
    });
    return { ...wait, timeoutMs: CLOSED_STREAM_ABSENCE_MS };
}

function toGapReachingWait(receiver: AlmConformanceStepInput, gap: EdgeOrderGapReach): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step: receiver,
        name: gap.name,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        payloadFields: {
            'data.kind': 'edge-order-gap',
            'data.typeId': toScenarioTypeId(receiver),
            ...(gap.fromPosition === undefined ? {} : { 'data.fromPosition': gap.fromPosition }),
            'data.reason': 'ended-at-sender'
        },
        historyFrom: 'cell'
    });
    return { ...wait, match: { ...wait.match, payloadMinimums: { 'data.toPosition': gap.reachesPosition } } };
}

/** One whole-room, best-effort send that asks no receipt; its number names it and its payload. */
function toUnretriedSendCommands(sender: AlmConformanceStepInput, seq: number): readonly RallarBlackBoxTestCommand[] {
    return [
        toSendCommand({
            ...sender,
            index: seq,
            payload: { marker: sender.scenarioId, seq },
            delivery: { reliability: 'best-effort', ack: 'none' }
        }),
        ...toAdmissionCommands({ ...sender, index: seq })
    ];
}
