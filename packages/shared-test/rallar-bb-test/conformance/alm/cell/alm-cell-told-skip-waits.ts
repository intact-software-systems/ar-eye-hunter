import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';

import type { RallarBlackBoxTestWaitCommand } from '../../../rallar-black-box-test-contracts.ts';

import { ALM_TOLD_SKIP_TOPIC, toDiagnosticWait } from '../alm-conformance-diagnostic-waits.ts';
import { toOrderingKey } from '../alm-conformance-ordering-commands.ts';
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
