import { expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    toOutboundTestAck,
    trackOutboundTestAcks,
    waitUntil
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function planTrackedSend(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send' }],
        ackTracking: trackOutboundTestAcks(['peer-1'])
    };
}

it('admits a control that arrives while the lane\'s batch runs between two of its claims, and parks nothing', async () => {
    const stores = createDefaultOutboundTestStores();
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const steps: string[] = [];
    const sent = Promise.withResolvers<ALOutboundPreparedSendResult>();
    let sending = false;
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: planTrackedSend,
        diagnostics: (event) => {
            if (event.kind === 'control-admission') {
                steps.push(`admitted:${event.outcome}`);
            }
            diagnostics.push(event);
        },
        sendPreparedMessage: async () => {
            sending = true;
            const result = await sent.promise;
            steps.push('send-claim-ended');
            return result;
        }
    });
    const message = createOutboundMessage('held');
    expect((await runtime.enqueueIfAbsent(message)).verdict).toMatchObject({ kind: 'admitted' });
    await waitUntil(() => sending);

    const admitted = runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');
    await sleep(20);
    expect(steps).toEqual([]);
    sent.resolve({ status: 'sent', submissionAttempted: true });

    expect(await admitted).toEqual({ kind: 'committed' });
    expect(steps).toEqual(['send-claim-ended', 'admitted:committed']);
    expect(diagnostics.filter((event) => event.kind === 'control-admission')).toMatchObject([
        { admission: 'direct', outcome: 'committed' }
    ]);
    const parked = await stores.workQueue.readWorkPage({
        typeId: toALOutboundWorkType(stores.admissionStore.namespace),
        status: EntityStatus.NEW,
        maxToRead: 16,
        order: 'key',
        cursor: null
    });
    expect(parked.entries.filter((entry) => entry.resource.includes('admit-control'))).toEqual([]);
});
