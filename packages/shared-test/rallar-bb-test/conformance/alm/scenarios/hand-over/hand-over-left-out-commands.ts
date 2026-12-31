import { AL_CONTROL_ORDERING_REPORT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toControlAdmissionWait, toOrderingPositionWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toBackpressureFaultCommand } from '../../alm-conformance-fault-commands.ts';
import { toOrderingKey } from '../../alm-conformance-ordering-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { toGapNackWait } from '../../alm-conformance-repair-waits.ts';
import type {
    AlmConformanceMessageStepInput,
    AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';

/** The recipient a left-out cell's WS-leg sends skip. */
export const HAND_OVER_LEFT_OUT_ROLE = 'recipient-b';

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
