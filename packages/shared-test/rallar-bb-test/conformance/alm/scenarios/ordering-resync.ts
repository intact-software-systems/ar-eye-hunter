import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';

import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import {
    ALM_STORAGE_DIAGNOSTICS_TOPIC,
    toControlAdmissionWait,
    toDiagnosticWait,
    toVerdictTimeoutMs
} from '../alm-conformance-diagnostic-waits.ts';
import { toHeldSendCommands } from '../alm-conformance-fault-commands.ts';
import { toAdmissionCommands, toSendCommand } from '../alm-conformance-message-commands.ts';
import { toOrderedSendCommands, toOrderingKey } from '../alm-conformance-ordering-commands.ts';
import { toAdmissionOutcomeWait, toSingleArrivalReceiverCommands } from '../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { HOP_ORDERED } from '../cell/to-alm-cell-skip-guard.ts';
import { toOrderedTrackRefillPause } from '../to-ordered-track-rate-commands.ts';
import { toSettledStateCommands } from '../to-settled-state-commands.ts';

/** Who refuses the gapped send on each carrier, and why: the hop that orders the track there. */
const RESYNC_CELLS = ALM_CARRIER_MATRIX['resync-recovery-owner'].cells;

const RESYNC_GAP_SEQ = 300;
/** The frame the receiver never receives over RTC: seq 300's record names it as the receiver's prior. */
const RESYNC_PRIOR_SEQ = RESYNC_GAP_SEQ - 1;

/**
 * A gap wider than the repair window is refused `resync-required` where the track is ordered. Over `ws` the WS server
 * orders it and refuses the jump from seq 1 to seq 300. Over the RTC carriers the receiver orders it, and the frame's
 * record states the receiver's prior (D525, D527): a bare jump reads as an omission there, so the sender holds seq 299
 * for good and seq 300 names it, 298 past the receiver's position.
 */
export const orderingResync: AlmConformanceScenarioDefinition = {
    scenarioId: 'ordering-resync',
    scenarioKey: 'ordering-resync',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('ordering-resync'),
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    hopOrdering: HOP_ORDERED,
    toSenderCommands: toOrderingResyncSenderCommands,
    toRecipientCommands: toOrderingResyncReceiverCommands
};

function toOrderingResyncSenderCommands(
    sender: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    return RESYNC_CELLS[sender.input.carrier].outcome.by === 'trusted-server'
        ? toRelayResyncSenderCommands(sender)
        : toPriorGapSenderCommands(sender);
}

/**
 * The gap opens only once the receiver acknowledged seq 1, so it holds a position when seq 300 arrives: a receiver
 * with none enters the track at seq 300. The hold of seq 299 is never released, since a late copy would be an
 * omission; the frame expires held. Seq 299 and seq 300 follow a refill of the track's bucket at the shipped ordered
 * track rate, so the rate refuses neither; they already wait for the receiver's acknowledgement, so how soon they follow
 * seq 1 is not what the cell proves.
 */
function toPriorGapSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toOrderedSendCommands(sender, 1),
        ...toSettledStateCommands({ ...sender, index: 1 }, 'acknowledged'),
        toOrderedTrackRefillPause(sender, 'held-gap'),
        ...toHeldSendCommands({ ...sender, index: RESYNC_PRIOR_SEQ }, toOrderedSendCommands(sender, RESYNC_PRIOR_SEQ)),
        ...toOrderedSendCommands(sender, RESYNC_GAP_SEQ)
    ];
}

/** Over ws the WS server is the relay that refuses the gapped send, so its NACK is the verdict, witnessed at the sender. */
function toRelayResyncSenderCommands(
    sender: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    const orderingKey = toOrderingKey(sender);
    return [
        toSendCommand({
            ...sender,
            index: 1,
            payload: { marker: sender.scenarioId, seq: 1 },
            delivery: { reliability: 'at-least-once', orderingKey, seq: 1 }
        }),
        ...toAdmissionCommands({ ...sender, index: 1 }),
        toSendCommand({
            ...sender,
            index: 2,
            payload: { marker: sender.scenarioId, seq: RESYNC_GAP_SEQ },
            delivery: { reliability: 'at-least-once', orderingKey, seq: RESYNC_GAP_SEQ }
        }),
        ...toAdmissionCommands({ ...sender, index: 2 }),
        toRelayResyncNackWait(sender)
    ];
}

/**
 * The sender admits the NACK as the word of its trusted server (R-S2c-ii-5) and states the rejection by the relay;
 * the send requested no ACK, so its handle is already transport-accepted and keeps that state. The verdict must be
 * `committed`: a refused NACK would mean the trusted-relay rule no longer holds.
 */
function toRelayResyncNackWait(sender: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return toControlAdmissionWait({
        step: { ...sender, index: 2 },
        name: 'relay-resync-nack',
        controlTypeId: AL_CONTROL_NACK_TYPE_ID,
        outcome: 'committed'
    });
}

/**
 * Over the RTC carriers the receiver is the hop that refuses the gapped send, so it proves its own verdict (D44) and,
 * when the lane installed the recording track break listener, the one resynchronization it was told of, with the
 * track's cursor. Over ws the relay refuses the send before the receiver sees it, so the same listener is proved never
 * told.
 */
function toOrderingResyncReceiverCommands(
    receiver: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    const [delivered, absentSecond] = toSingleArrivalReceiverCommands(receiver);
    const refusal = RESYNC_CELLS[receiver.input.carrier].outcome;
    const recordsBreaks = receiver.input.trackBreakListener === 'record';
    if (refusal.by === 'trusted-server') {
        return [delivered, absentSecond, ...(recordsBreaks ? [toNoTrackBreakReportWait(receiver)] : [])];
    }
    return [
        delivered,
        toAdmissionOutcomeWait(receiver, {
            name: 'resync-outcome',
            contains: `"carrier":"rtc","outcome":"not-handled","reason":"${refusal.reason}"`,
            timeoutMs: toVerdictTimeoutMs(receiver.input.deadlineMs)
        }),
        ...(recordsBreaks ? toTrackBreakReportWaits(receiver) : []),
        absentSecond
    ];
}

/**
 * The `ordering-track-break-reported` storage event, in its emitted key order (`kind`, then the break: its `kind`,
 * `orderingKey`, `senderId`, `epoch`, `lastContiguousSeq`, `expectedSeq`, `observedSeq`, `carrier`). The sender's peer
 * id is unknown when the recipe is authored and sits between the track and the cursor, so the track and the cursor are
 * matched by two waits on the one event: the track stood at seq 1 and expected 2 when seq 300 arrived over RTC.
 */
function toTrackBreakReportWaits(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const cursor = `"lastContiguousSeq":1,"expectedSeq":2,"observedSeq":${RESYNC_GAP_SEQ},"carrier":"rtc"}}`;
    return [
        toDiagnosticWait({
            step: receiver,
            name: 'ordering-track-break-reported',
            topic: ALM_STORAGE_DIAGNOSTICS_TOPIC,
            historyFrom: 'cell',
            contains: toTrackBreakReportText(receiver)
        }),
        toDiagnosticWait({
            step: receiver,
            name: 'ordering-track-break-cursor',
            topic: ALM_STORAGE_DIAGNOSTICS_TOPIC,
            historyFrom: 'cell',
            contains: cursor
        })
    ];
}

/**
 * The page states no break of the cell's track, from the cell's first event to the end of this wait's own window. The
 * wait follows the window in which no second arrival came, so its history holds that window.
 */
function toNoTrackBreakReportWait(receiver: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return toDiagnosticWait({
        step: receiver,
        name: 'no-ordering-track-break-reported',
        topic: ALM_STORAGE_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        absent: true,
        contains: toTrackBreakReportText(receiver)
    });
}

/** How the cell track's `ordering-track-break-reported` event begins: its kind, the break's kind, the ordering key. */
function toTrackBreakReportText(receiver: AlmConformanceStepInput): string {
    return `"kind":"ordering-track-break-reported","trackBreak":{"kind":"resync-required","orderingKey":"${
        toOrderingKey(receiver)
    }",`;
}
