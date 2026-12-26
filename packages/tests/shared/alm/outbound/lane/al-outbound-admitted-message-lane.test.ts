import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundDispatchPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';

import { createDefaultVolatileSessionBudget } from '../../../../shared-web/default-volatile-session-budget.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage
} from '../../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../outbound-test-payload.ts';

type Plan = ALOutboundDispatchPlan<OutboundTestPayload>;

function planIn(lane: Plan['lane']): (msg: ALMessage) => Plan {
    return (msg) => ({
        msg: toALOutboundMessage(msg, normalizeALQosPolicy(msg, {}).effective),
        dropReasonCode: undefined,
        lane,
        preparedMessages: [{ kind: 'send' }]
    });
}

function createLanes(lane: Plan['lane']) {
    const stores = createDefaultOutboundTestStores();
    const plan = planIn(lane);
    const runtime = createDefaultOutboundTestRuntime({
        carrier: 'rtc',
        stores,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeOutboundTestPayload },
            createVolatileALOutboundMemory({}, createDefaultVolatileSessionBudget())
        ),
        planOutgoingMessage: plan,
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
    });
    return { plan, runtime, stores };
}

describe('whether a runtime admitted a message', () => {
    it.each(['volatile', 'durable'] as const)('is read from the %s lane its plan names', async (lane) => {
        const { plan, runtime } = createLanes(lane);
        const admitted = createOutboundMessage('admitted');
        const other = createOutboundMessage('never-seen');
        await runtime.enqueueIfAbsent(admitted, plan(admitted));

        expect(await runtime.hasAdmitted(admitted.id.msgId, plan(admitted))).toBe(true);
        expect(await runtime.hasAdmitted(other.id.msgId, plan(other))).toBe(false);
    });

    it('is known for a memory-only message while the durable store cannot be read', async () => {
        const { plan, runtime, stores } = createLanes('volatile');
        vi.spyOn(stores.admissionStore, 'hasSentMessageAdmission').mockRejectedValue(new Error('The durable store is closed.'));
        const msg = createOutboundMessage('never-seen');

        expect(await runtime.hasAdmitted(msg.id.msgId, plan(msg))).toBe(false);
    });
});
