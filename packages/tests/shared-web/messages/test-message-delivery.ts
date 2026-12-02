import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALAckMode } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

export interface MessageDeliveryFixture {
    readonly handle: RallarMessageHandle;
    readonly registry: BrowserRallarDeliveryRegistry;
}

let messageSequence = 0;

export function createMessageDelivery(
    carrier: ALDeliveryCarrier,
    verdict: ALDeliveryAdmissionVerdict | undefined,
    ack: ALAckMode = 'none'
): MessageDeliveryFixture {
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 1,
        cancel: () => {}
    });
    const handle = registry.open({
        message: {
            id: { v: 4, msgId: `test-message-${++messageSequence}`, ts: Date.now(), senderId: 'client-1', traceId: 'trace-test-message-delivery' },
            route: { topicId: 'test', contextId: 'test', resourceId: 'test' },
            payload: { typeId: 'test', contentType: 'application/json', resource: '{}' },
            delivery: ack === 'none' ? undefined : { reliability: 'at-least-once', ack }
        },
        carrier: carrier,
        readDeadlineEpochMs: Date.now
    });
    if (verdict) {
        registry.record({
            kind: 'admission',
            msgId: handle.msgId,
            carrier,
            atMs: Date.now(),
            verdict,
            trackedReceiptAlgo: handle.lifecycle().receiptAlgo,
            traceId: 'trace-test-message-delivery'
        });
    }
    return { handle, registry };
}
