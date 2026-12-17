import { expect, it, onTestFinished, vi } from 'vitest';

import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundAdmittedDelivery } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { computeALInboundWorkEntry, decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';

import { observeRtcDispatch } from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-rtc-dispatch.ts';
import { createInboundTestMessage } from '../shared/alm/inbound-runtime-test-fixture.ts';

function createDelivery(typeId: string): Parameters<ALInboundAdmittedDelivery['deliver']> {
    const original = createInboundTestMessage({ msgId: 'test', traceId: 'trace', durability: 'volatile' });
    const msg = { ...original, payload: { ...original.payload, typeId, resource: 'private' } };
    const { entry } = computeALInboundWorkEntry({
        signsForRecipient: false,
        namespace: 'test',
        effectId: 'dispatch:sender:test',
        payload: { kind: 'dispatch-local', message: toALInboundMessageReference(msg) },
        observedAtMs: 0,
        expireAtTimestamp: 30000,
        carrier: 'ws'
    });
    return [decodeALInboundWorkEntry(entry, 'test'), {
        msg,
        source: { kind: 'trusted-server' },
        plan: planALMessageHandling(msg, { selfPeerId: 'receiver', nowMs: 100 })
    }];
}

it.each(['dispatch-control', 'sustained'] as const)('records %s occupancy without blocking, changing results, or tracing unrelated traffic', async (mode) => {
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const records: string[] = [];
    const failure = new Error('private');
    let fail = false;
    const worker: Pick<ALInboundAdmittedDelivery, 'deliver'> = {
        async deliver() {
            await new Promise((resolve) => setTimeout(resolve, fail ? 80 : 20));
            if (fail) {
                throw failure;
            }
            return 'retry';
        }
    };
    observeRtcDispatch(worker, mode, (line) => records.push(line));
    const unrelated = worker.deliver(...createDelivery('other'));
    await vi.advanceTimersByTimeAsync(20);
    expect(await unrelated).toBe('retry');
    const first = worker.deliver(...createDelivery('rtc-signaling'));
    const heldMs = mode === 'sustained' ? 29 : 0;
    await vi.advanceTimersByTimeAsync(20 + heldMs);
    expect(await first).toBe('retry');
    expect(records).toHaveLength(1);
    expect(JSON.parse(records[0])).toMatchObject({
        component: 'rtc-signaling-dispatch',
        operation: 'deliver',
        status: 'ok',
        durationMs: 20 + heldMs,
        traceId: 'trace',
        atEpochMs: 1040 + heldMs,
        details: { ordinal: 1, senderId: 'sender', msgId: 'test', startedAtEpochMs: 1020, returnedAtEpochMs: 1040, requestedMs: heldMs ? 49 : 0, heldMs }
    });
    fail = true;
    const rejection = expect(worker.deliver(...createDelivery('rtc-signaling'))).rejects.toBe(failure);
    await vi.advanceTimersByTimeAsync(80);
    await rejection;
    expect(JSON.parse(records[1])).toMatchObject({
        status: 'error',
        durationMs: 80,
        details: { ordinal: 2, heldMs: 0, requestedMs: heldMs ? 43 : 0 }
    });
    expect(records.join('')).not.toContain('private');
});

it.each(['return', 'throw'])('preserves the worker %s when the timing sink throws', async (outcome) => {
    const failure = new Error('delivery failed');
    const worker: Pick<ALInboundAdmittedDelivery, 'deliver'> = {
        async deliver() {
            if (outcome === 'throw') {
                throw failure;
            }
            return 'retry';
        }
    };
    observeRtcDispatch(worker, 'dispatch-control', () => {
        throw new Error('timing failed');
    });
    const delivery = worker.deliver(...createDelivery('rtc-signaling'));
    if (outcome === 'throw') {
        await expect(delivery).rejects.toBe(failure);
    }
    else {
        await expect(delivery).resolves.toBe('retry');
    }
});
