import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';

export type OutboundTestDequeueDependencies<TPrepared> = Pick<
    ALOutboundMessageRuntime.Dependencies<TPrepared>,
    'dequeue' | 'planDequeuedMessage' | 'afterDequeueAdmission' | 'planRepairMessage' | 'diagnostics' | 'settlements'
>;

/**
 * A test runtime that claims no queue type of its own: the default dequeue resilience, its outgoing planner again at a
 * dequeue, and no dequeue, repair, diagnostics or settlement hook. Spread it first; a key stated after it wins.
 */
export function createOutboundTestDequeueDependencies<TPrepared>(
    planOutgoingMessage: ALOutboundPlanner<TPrepared>
): OutboundTestDequeueDependencies<TPrepared> {
    return {
        dequeue: { types: new Set<string>(), resilience: createDefaultALOutboundDequeueResilience() },
        planDequeuedMessage: planOutgoingMessage,
        afterDequeueAdmission: undefined,
        planRepairMessage: undefined,
        diagnostics: undefined,
        settlements: undefined
    };
}
