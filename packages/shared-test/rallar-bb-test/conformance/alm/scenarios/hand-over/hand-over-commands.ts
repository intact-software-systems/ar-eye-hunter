import { AL_CONTROL_ORDERING_REPORT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    toControlAdmissionWait,
    toDiagnosticWait,
    toOrderingPositionWait
} from '../../alm-conformance-diagnostic-waits.ts';
import { toBackpressureFaultCommand } from '../../alm-conformance-fault-commands.ts';
import { toResultAssertion } from '../../alm-conformance-message-commands.ts';
import { toOrderingKey, type AlmConformanceOrderedSendOptions } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { toGapNackWait } from '../../alm-conformance-repair-waits.ts';
import type {
    AlmConformanceMessageStepInput,
    AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toScenarioTypeId } from '../../alm-conformance-step-identities.ts';

/** A hand-over cell's sends: ordered, receipted by every recipient, and durable, so the server records the WS copy. */
export const HAND_OVER_SEND_OPTIONS: AlmConformanceOrderedSendOptions = {
    ack: 'receiver',
    durability: 'local-outbox'
};

/** The recipient a left-out cell's WS-leg sends skip. */
export const HAND_OVER_LEFT_OUT_ROLE = 'recipient-b';

/** How long the server has to hand a WS-leg copy to its recipients before the next RTC send leaves. */
export const HAND_OVER_SERVER_DELIVERY_MS = 1_000;

/** The detail a recipient's admission states for a copy below its position on the track (`al-policy.ts`). */
const STALE_DROP_REASON = 'Ordering runtime rejected message as stale';

type HandOverFact = readonly [field: string, expected: string];

const HANDED_OVER_LEG_FACTS: readonly HandOverFact[] = [['carrierFallback.from', 'rtc'], ['carrierFallback.to', 'ws']];
const HANDED_OVER_FACTS: readonly HandOverFact[] = [...HANDED_OVER_LEG_FACTS, ['carrierFallback.reason', 'not-ready']];

/**
 * An admission-time hand-over is the refused RTC leg's evidence row, not a `carrierFallback`: the RTC row reads `refused`
 * `congested` before the WS row.
 */
const CONGESTED_AT_ADMISSION_FACTS: readonly HandOverFact[] = [
    ['attemptCarriers.0', 'rtc'],
    ['attemptOutcomes.0', 'refused'],
    ['attemptRefusalReasons.0', 'congested'],
    ['attemptCarriers.1', 'ws']
];

/**
 * The send of `step.index` was handed from its RTC leg to WS on `not-ready` attempts (D56), read on the acknowledged
 * observation `toReachedCommands` made of it.
 */
export function toHandedOverToWsAssertions(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return toAcknowledgedFactAssertions(step, HANDED_OVER_FACTS);
}

/** The send of `step.index` was handed from its RTC leg to WS after admission, for whichever reason. */
export function toHandedOverLegAssertions(step: AlmConformanceMessageStepInput): readonly RallarBlackBoxTestCommand[] {
    return toAcknowledgedFactAssertions(step, HANDED_OVER_LEG_FACTS);
}

/**
 * The send of `step.index`, one of several held at once, was handed from its RTC leg to WS after admission: on its own
 * `not-ready` attempts, or taken as `track-order` by a higher send of the track whose third attempt came first (ruling
 * 9). Each leg's attempts run on their own schedule, so which of the held sends triggers first is not fixed.
 */
export function toHandedOverWithTrackAssertions(
    step: AlmConformanceMessageStepInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toHandedOverLegAssertions(step),
        toResultAssertion({
            step,
            name: `assert-carrierFallback-reason-${step.index}`,
            resultName: `observe-acknowledged-${step.index}`,
            field: 'carrierFallback.reason',
            operator: 'matches',
            expected: '^(not-ready|track-order)$'
        })
    ];
}

/**
 * The send of `step.index` was refused `congested` at RTC admission and went to WS at once (D185), read on the
 * observation of the state its handle was last observed in: `acknowledged` for a receipted send, `transport-accepted`
 * for one that asks no receipt.
 */
export function toCongestedAtAdmissionAssertions(
    step: AlmConformanceMessageStepInput,
    observed: 'acknowledged' | 'transport-accepted' = 'acknowledged'
): readonly RallarBlackBoxTestCommand[] {
    return toAcknowledgedFactAssertions(step, CONGESTED_AT_ADMISSION_FACTS, observed);
}

/**
 * `send` with the RTC leg held at its watermark (D184), so a best-effort send among it is refused `congested` at RTC
 * admission and is a fresh WS-leg admission: it mints its sequence on WS and asks for its ordering report.
 */
export function toCongestedAtAdmissionSends(
    step: AlmConformanceStepInput,
    name: string,
    send: readonly RallarBlackBoxTestCommand[]
): readonly RallarBlackBoxTestCommand[] {
    return [
        toBackpressureFaultCommand(step, `hold-backpressure-${name}`, 'until-cleared'),
        ...send,
        toBackpressureFaultCommand(step, `release-backpressure-${name}`, 0)
    ];
}

/**
 * The origin committed the WS server's ordering report of the send of `step.index`: its WS leg's audience moved the
 * shared positions and left the room-wide floor. A cell that reads its RTC record past a WS-leg send asserts it, so it
 * cannot pass on a record that never waited for a report.
 */
export function toOrderingReportCommittedWait(step: AlmConformanceMessageStepInput): RallarBlackBoxTestCommand {
    return toControlAdmissionWait({
        step,
        name: `ordering-report-${step.index}`,
        controlTypeId: AL_CONTROL_ORDERING_REPORT_TYPE_ID,
        outcome: 'committed'
    });
}

function toAcknowledgedFactAssertions(
    step: AlmConformanceMessageStepInput,
    facts: readonly HandOverFact[],
    observed: 'acknowledged' | 'transport-accepted' = 'acknowledged'
): readonly RallarBlackBoxTestCommand[] {
    return facts.map(([field, expected]) =>
        toResultAssertion({
            step,
            name: `assert-${field.replaceAll('.', '-')}-${step.index}`,
            resultName: `observe-${observed}-${step.index}`,
            field,
            operator: 'equals',
            expected
        })
    );
}

/**
 * The recipient reads the track's `count` sends in sequence order, none twice, and states no omission, no refused entry
 * and no stale copy on it: a copy the hand-over moved to WS neither skips a send RTC carries nor lands behind one.
 */
export function toInOrderOnceRecipientCommands(
    recipient: AlmConformanceStepInput,
    count: number
): readonly RallarBlackBoxTestCommand[] {
    const track = toOrderingKey(recipient);
    return [
        toReceivedCommand({ ...recipient, index: count, count, absent: false, ascendingBy: 'seq' }),
        toReceivedCommand({ ...recipient, index: count + 1, count: count + 1, absent: true }),
        toOrderingPositionWait(recipient, { name: 'no-omitted', status: 'omitted', track, absent: true }),
        toOrderingPositionWait(recipient, { name: 'no-before-entry', status: 'before-entry', track, absent: true }),
        toDiagnosticWait({
            step: recipient,
            name: 'no-stale',
            topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
            historyFrom: 'cell',
            payloadFields: {
                'data.kind': 'admission-outcome',
                'data.typeId': toScenarioTypeId(recipient),
                'data.reason': STALE_DROP_REASON
            },
            absent: true
        })
    ];
}

/**
 * A recipient some WS-leg sends left out reads only the sends named, in sequence order, none twice, and enters or skips
 * past the rest without a refused entry or a stale copy: nothing it waits for is a sequence it was never sent.
 */
export function toLeftOutRecipientCommands(
    recipient: AlmConformanceStepInput,
    seqs: readonly number[]
): readonly RallarBlackBoxTestCommand[] {
    const track = toOrderingKey(recipient);
    const last = seqs[seqs.length - 1]!;
    return [
        toReceivedCommand({ ...recipient, index: last, count: seqs.length, absent: false, ascendingBy: 'seq' }),
        toReceivedCommand({ ...recipient, index: last + 1, count: seqs.length + 1, absent: true }),
        toOrderingPositionWait(recipient, { name: 'no-before-entry', status: 'before-entry', track, absent: true })
    ];
}

/** The sender's track drew no gap NACK in the cell: no recipient waited for a sequence it was never sent. */
export function toNoGapNackWait(sender: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return toGapNackWait({ step: sender, name: 'no-gap-nack', orderingKey: toOrderingKey(sender), absent: true });
}
