import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundDispatchPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';

import { createDefaultVolatileSessionBudget } from '../../../../shared-web/default-volatile-session-budget.ts';
import { createDefaultOutboundTestRuntime, createDefaultOutboundTestStores, createOutboundMessage } from '../../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../outbound-test-payload.ts';

type PlannedLane = ALOutboundDispatchPlan<OutboundTestPayload>['lane'];

function planIn(lane: PlannedLane): (msg: ALMessage) => ALOutboundDispatchPlan<OutboundTestPayload> {
    return (msg) => ({
        msg: toALOutboundMessage(msg, normalizeALQosPolicy(msg, {}).effective),
        dropReasonCode: undefined,
        lane,
        preparedMessages: [{ kind: 'send' }]
    });
}

/** Passes on a message this runtime never forwarded, and tells which lane's store then holds it. */
async function retransmitUnknown(lane: PlannedLane): Promise<Readonly<{ durable: boolean; volatile: boolean; }>> {
    const stores = createDefaultOutboundTestStores();
    const volatileStores = createVolatileALOutboundRuntimeStores(
        { decodePrepared: decodeOutboundTestPayload },
        createVolatileALOutboundMemory({}, createDefaultVolatileSessionBudget())
    );
    const plan = planIn(lane);
    const runtime = createDefaultOutboundTestRuntime({
        carrier: 'rtc',
        stores,
        volatileStores,
        planOutgoingMessage: plan,
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true })
    });
    const msg = createOutboundMessage('never-forwarded');

    const { verdict } = await runtime.retransmitAdmittedMessage({ msg, plan: plan(msg), attemptIdentity: 'passed-on-late' });

    expect(verdict.kind).toBe('admitted');
    return {
        durable: await stores.admissionStore.readStoredMessage(msg.id.msgId) !== undefined,
        volatile: await volatileStores.admissionStore.readStoredMessage(msg.id.msgId) !== undefined
    };
}

describe('the lane of a retransmission whose message no lane holds', () => {
    it('is the memory lane when its plan is volatile, and nothing is stored durably', async () => {
        expect(await retransmitUnknown('volatile')).toEqual({ durable: false, volatile: true });
    });

    it('is the durable lane when its plan is durable', async () => {
        expect(await retransmitUnknown('durable')).toEqual({ durable: true, volatile: false });
    });
});
