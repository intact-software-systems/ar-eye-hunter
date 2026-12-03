import { afterEach, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE, toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { ALWorkHandler } from '@shared/alm/work/al-work-handler.ts';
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

/** Counts the tasks handed to any work handler's `runInTurn`, which then runs them as it would. */
function countTurnsHanded(): { readonly count: number; } {
    const prototype = ALWorkHandler.prototype;
    const runInTurn = prototype.runInTurn;
    const handed = { count: 0 };
    vi.spyOn(prototype, 'runInTurn').mockImplementation(function<T> (this: ALWorkHandler, task: () => Promise<T>) {
        handed.count += 1;
        return runInTurn.call(this, task) as Promise<T>;
    });
    return handed;
}

afterEach(() => vi.restoreAllMocks());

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

    const handed = countTurnsHanded();
    const admitted = runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');
    await waitUntil(() => handed.count === 1);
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

it('admits a control past a page of waiting turns at once, beside the claim in flight', async () => {
    const stores = createDefaultOutboundTestStores();
    const steps: string[] = [];
    const sent = Promise.withResolvers<ALOutboundPreparedSendResult>();
    let sending = false;
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: planTrackedSend,
        diagnostics: (event) => {
            if (event.kind === 'control-admission') {
                steps.push(`admitted:${event.msgId}`);
            }
        },
        sendPreparedMessage: async () => {
            sending = true;
            const result = await sent.promise;
            steps.push('send-claim-ended');
            return result;
        }
    });
    const message = createOutboundMessage('held');
    await runtime.enqueueIfAbsent(message);
    await waitUntil(() => sending);
    const handed = countTurnsHanded();
    const page = Array.from(
        { length: AL_OUTBOUND_WORK_PAGE_SIZE },
        (_, index) => runtime.acceptControlMessage(toOutboundTestAck(message, `peer-${index + 2}`), 'peer')
    );
    await waitUntil(() => handed.count === AL_OUTBOUND_WORK_PAGE_SIZE);

    const pastThePage = await runtime.acceptControlMessage(toOutboundTestAck(message, 'peer-1'), 'peer');

    expect(pastThePage).toEqual({ kind: 'committed' });
    expect(steps).toEqual(['admitted:control-peer-1']);
    sent.resolve({ status: 'sent', submissionAttempted: true });
    await Promise.all(page);
    expect(steps.slice(0, 2)).toEqual(['admitted:control-peer-1', 'send-claim-ended']);
    expect(steps).toHaveLength(AL_OUTBOUND_WORK_PAGE_SIZE + 2);
});
