import type { ALInboundDispatchDisposition } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';

import { ALM_INBOUND_MESSAGE_TOPICS } from '../../../alm/messages-received/observe-alm-matching-messages.ts';
import type { RallarBlackBoxTestWaitCommand } from '../../../rallar-black-box-test-contracts.ts';

import { ALM_INBOUND_DIAGNOSTICS_TOPIC } from '../alm-conformance-diagnostic-waits.ts';
import { PUBLICATION_WORKLOAD_FRAME_TYPE_ID } from './to-publication-workload-payload.ts';

/**
 * The dispatch decisions a page records only once its plan delivers a frame here: each comes after the plan's
 * `localDelivery` check, on the way to the application's port. A frame a page only forwards ends `local-disabled`, or
 * records no dispatch at all; `shutdown`, `expired`, `plan-retry` and `plan-dropped` come before that check.
 */
export const PUBLICATION_WORKLOAD_APPLICATION_DISPOSITIONS: readonly ALInboundDispatchDisposition[] = [
    'ordering-retry',
    'ordering-completed',
    'consumer-unavailable',
    'port-retry',
    'port-threw',
    'port-returned'
];

/**
 * An excluded member's gates, read over its page's whole history once the publishers drained: no copy of a frame on
 * its inbound log, over either carrier, and no dispatch of a frame toward its application. The first fails a breach
 * the harness's own listeners see: a WS copy, which the connect's subscription logs whatever the election, or an RTC
 * copy delivered to a listener. The second fails a breach no listener sees: over RTC a page with no election has no
 * listener of the granted topic, so a delivered copy would log nothing, but its plan would still dispatch it.
 */
export function createPublicationWorkloadExclusionGates(
    commandPrefix: string
): readonly RallarBlackBoxTestWaitCommand[] {
    return [
        ...ALM_INBOUND_MESSAGE_TOPICS.map((topic): RallarBlackBoxTestWaitCommand => ({
            kind: 'wait',
            commandId: `${commandPrefix}-no-copy-${topic.split('.').at(-2)}`,
            match: { kind: 'message', topic, payloadFields: { 'data.typeId': PUBLICATION_WORKLOAD_FRAME_TYPE_ID } },
            absent: true,
            timeoutMs: 0
        })),
        ...PUBLICATION_WORKLOAD_APPLICATION_DISPOSITIONS.map((disposition): RallarBlackBoxTestWaitCommand => ({
            kind: 'wait',
            commandId: `${commandPrefix}-no-dispatch-${disposition}`,
            match: {
                kind: 'diagnostic',
                topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
                payloadFields: {
                    'data.kind': 'dispatch-decision',
                    'data.typeId': PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
                    'data.disposition': disposition
                }
            },
            absent: true,
            timeoutMs: 0
        }))
    ];
}
