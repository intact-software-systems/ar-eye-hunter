import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
    toDiagnosticWait
} from '../../alm-conformance-diagnostic-waits.ts';
import { toOrderedSendCommands } from '../../alm-conformance-ordering-commands.ts';
import { toAckHoldFaultCommand } from '../../alm-conformance-receipt-commands.ts';
import {
    SMOKE_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toRecoveryTtlMs } from '../../alm-conformance-session-commands.ts';
import { toCommandId, toConnectionName, toScenarioTypeId } from '../../alm-conformance-step-identities.ts';
import {
    toAlmReloadCheckpoint,
    toReloadCommand,
    toReloadPhaseHealthCommand,
    toRestoredReconnectCommand
} from '../../cell/to-alm-reload-checkpoint.ts';
import { toSequences } from '../fault-streams/ordered-stream.ts';
import { SUBSCRIPTION_ABSENCE_MS } from '../topic-subscription/topic-subscription-budgets.ts';
import { HAND_OVER_SEND_OPTIONS, toInOrderOnceRecipientCommands } from './hand-over-commands.ts';

/** Two sends, the ordered track rate's shipped burst, so the stream is admitted at once at the shipped figure. */
const STREAM_LENGTH = 2;
const STREAM = toSequences(1, STREAM_LENGTH);
/** Every terminal delivery state but `acknowledged`: the reloaded page must state none of them for a resumed send. */
const UNACKNOWLEDGED_ENDS = ['rejected', 'expired', 'superseded', 'failed', 'cancelled', 'unobservable'] as const;

/**
 * A durable RTC send a reload resumed hands over to WS (P4). The receiver withholds its RTC ACKs, so the sender's
 * two ordered, receipted, durable sends reach it over RTC and stay unacknowledged; the sender reloads before their
 * RTC receipt runs out (≈8 s from admission). The reloaded page restores them, and the composition watches each resumed
 * RTC leg as a live one: its RTC attempts end `not-ready`, `not-yet-in-sync` or with its receipt exhausted, and each
 * hands over to WS with the envelope the old page stored. The receiver refuses each WS copy as a duplicate and ACKs it
 * again over WS (R-S3b-1), reads the stream in order, each send once, and the reloaded page states an `acknowledged`
 * `resumed-send-outcome`.
 *
 * The lane carries no result across a reload, so the reloaded page cannot name a send by the id the old page's send
 * returned: the receiver proves each send's hand-over by its WS duplicate, named by the id its own arrival read, and
 * the sender reads that the resumed outcomes it states are `acknowledged`, and none ends in any other terminal state.
 */
export const handOverReload: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-reload',
    scenarioKey: 'hand-over-reload',
    tags: SMOKE_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    toSenderCommands: toHandOverReloadSenderCommands,
    toRecipientCommands: toHandOverReloadReceiverCommands,
    toReloadCheckpoint: (step) =>
        toAlmReloadCheckpoint(step, {
            senderPrefixEnd: `assert-admitted-${STREAM_LENGTH}`,
            senderSuffixEnd: 'no-resumed-unacknowledged',
            receiverReadyEnd: 'health-before',
            receiverAbsenceEnd: `arrived-${STREAM_LENGTH}`,
            receiverRecoveryEnd: 'health-after'
        })
};

/** The reload follows the last admission at once, so it lands well inside the RTC receipt's retries. */
function toHandOverReloadSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const options = {
        ...HAND_OVER_SEND_OPTIONS,
        ttlMs: toRecoveryTtlMs(sender.input.deadlineMs),
        commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS
    };
    return [
        ...STREAM.flatMap((seq) => toOrderedSendCommands(sender, seq, options)),
        toReloadCommand(sender),
        toRestoredReconnectCommand(sender),
        toResumedOutcomeWait(sender, 'acknowledged'),
        {
            kind: 'parallel',
            commandId: toCommandId(sender, 'no-resumed-unacknowledged'),
            timeoutMs: SUBSCRIPTION_ABSENCE_MS + RESPONSE_MARGIN_MS,
            groups: UNACKNOWLEDGED_ENDS.map((state) => ({
                groupId: `no-resumed-${state}`,
                commands: [toResumedOutcomeWait(sender, state)]
            }))
        }
    ];
}

/**
 * A `resumed-send-outcome` the reloaded page states, or, for an unacknowledged end, its absence; the absences run side by
 * side, so the cell waits one absence window for all of them.
 */
function toResumedOutcomeWait(
    sender: AlmConformanceStepInput,
    state: 'acknowledged' | typeof UNACKNOWLEDGED_ENDS[number]
): RallarBlackBoxTestCommand {
    const acknowledged = state === 'acknowledged';
    return toDiagnosticWait({
        step: sender,
        name: acknowledged ? 'resumed-acknowledged' : `no-resumed-${state}`,
        topic: ALM_OUTBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        payloadFields: { 'data.kind': 'resumed-send-outcome', 'data.state': state },
        ...(acknowledged ? {} : { absent: true })
    });
}

/**
 * The ACK hold leads the body, so the lane arms it before the sender's first send. The stream arrives over RTC before
 * the reload; once the reloaded page handed every send over, the receiver states the WS copy of each as a duplicate.
 */
function toHandOverReloadReceiverCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toAckHoldFaultCommand(receiver, 'hold-ack', 'until-cleared'),
        toReloadPhaseHealthCommand(receiver, 'health-before'),
        ...STREAM.map((seq) => toArrivalWait(receiver, seq)),
        ...toInOrderOnceRecipientCommands(receiver, STREAM_LENGTH),
        ...STREAM.map((seq) => toWsDuplicateWait(receiver, seq)),
        toAckHoldFaultCommand(receiver, 'release-ack', 0),
        toReloadPhaseHealthCommand(receiver, 'health-after')
    ];
}

/** The first copy of send `seq` the receiver records, named by the cell's type, whichever carrier brought it. */
function toArrivalWait(receiver: AlmConformanceStepInput, seq: number): RallarBlackBoxTestWaitCommand {
    return {
        kind: 'wait',
        commandId: toCommandId(receiver, `arrived-${seq}`),
        match: {
            kind: 'message',
            connection: toConnectionName(receiver),
            payloadFields: { 'data.typeId': toScenarioTypeId(receiver), 'data.payload.seq': seq }
        },
        timeoutMs: receiver.input.deadlineMs + NON_EXPIRING_SEND_TIMEOUT_MS - RESPONSE_MARGIN_MS
    };
}

/** The receiver refused the WS copy of send `seq`, which it first admitted over RTC, as a duplicate. */
function toWsDuplicateWait(receiver: AlmConformanceStepInput, seq: number): RallarBlackBoxTestCommand {
    const msgId = `{resultCache.${toCommandId(receiver, `arrived-${seq}`)}.value.event.payload.data.msgId}`;
    return toDiagnosticWait({
        step: receiver,
        name: `ws-duplicate-${seq}`,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: `"msgId":"${msgId}","typeId":"${
            toScenarioTypeId(receiver)
        }","carrier":"ws","outcome":"not-handled","reason":"duplicate"`,
        payloadFields: { 'data.kind': 'admission-outcome' }
    });
}
