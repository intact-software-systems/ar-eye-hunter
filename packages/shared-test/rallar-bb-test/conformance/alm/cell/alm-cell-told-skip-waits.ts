import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { ALM_TOLD_SKIP_TOPIC, toDiagnosticWait } from '../alm-conformance-diagnostic-waits.ts';
import { toOrderingKey } from '../alm-conformance-ordering-commands.ts';
import { isAlmRecipientRole } from '../alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';

/** One range of the cell's track its recipient's app is told it skips, and why. */
export interface AlmConformanceToldSkip {
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ALInboundOrderingSkipReason;
}

/**
 * The skip the recipient's app is told, as its recording listener states it. One sender holds the cell's track, so its
 * ordering key names it; the fields are matched whatever their key order. Only a recipient whose connect records track
 * breaks states one (`trackBreakListener`).
 */
export function toToldSkipWait(
    step: AlmConformanceStepInput,
    skip: AlmConformanceToldSkip
): RallarBlackBoxTestWaitCommand {
    return toDiagnosticWait({
        step,
        name: `told-${skip.reason}-${skip.fromSeq}-${skip.throughSeq}`,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        payloadFields: {
            'data.orderingKey': toOrderingKey(step),
            'data.fromSeq': skip.fromSeq,
            'data.throughSeq': skip.throughSeq,
            'data.reason': skip.reason
        }
    });
}

/** Whether the recipient's connect records the skips its app is told, so a cell may wait for them. */
export function isAlmToldSkipRecorded(step: AlmConformanceStepInput): boolean {
    return step.input.trackBreakListener === 'record';
}

/** Only a recipient is told of skips in the lane's cells, so only its connect installs the recording listener. */
export function isAlmTrackBreakListenerInstalled(step: AlmConformanceStepInput): boolean {
    return isAlmToldSkipRecorded(step) && isAlmRecipientRole(step.role);
}

/**
 * A role whose page records the skips its app is told, and whose commands wait for none, ends its cell proving it was
 * told none: a session that gives a sequence up delivers on, so the cell would otherwise pass over a sender's fault. A
 * role that waits for the skips it is told keeps its own list instead.
 */
export function isAlmToldSkipGuarded(
    step: AlmConformanceStepInput,
    commands: readonly RallarBlackBoxTestCommand[]
): boolean {
    return isAlmTrackBreakListenerInstalled(step) && !commands.some(isToldSkipWait);
}

/**
 * The page told its app no skip of the cell's tracks in the cell: the one its prefix names, each numbered after it,
 * and one keyed by the scenario's bare key. An earlier cell's track can still be told a skip on the same page, so the
 * guard reads its own cell's history, and only after the role's every arrival wait, at no cost: a skip is told in its
 * place in the delivery chain, before any copy above it is delivered.
 */
export function toNoneToldSkipWaits(step: AlmConformanceStepInput): readonly RallarBlackBoxTestWaitCommand[] {
    return [
        toNoneToldSkipWait(step, 'none-told-on-track', `"orderingKey":"${toOrderingKey(step)}`),
        toNoneToldSkipWait(step, 'none-told-on-key', `"orderingKey":"${step.scenarioKey}"`)
    ];
}

function toNoneToldSkipWait(
    step: AlmConformanceStepInput,
    name: string,
    contains: string
): RallarBlackBoxTestWaitCommand {
    const absence = toDiagnosticWait({
        step,
        name,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        contains,
        absent: true
    });
    return { ...absence, timeoutMs: 0 };
}

function isToldSkipWait(command: RallarBlackBoxTestCommand): boolean {
    return command.kind === 'wait' && command.match.topic === ALM_TOLD_SKIP_TOPIC && command.absent !== true;
}
