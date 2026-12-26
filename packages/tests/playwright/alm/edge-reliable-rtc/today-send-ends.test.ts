import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { EDGE_TRIAL_TTL_MS } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { TodaySendEnds } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/today-send-ends.ts';
import { createTrialSend, TRIAL_SENT_AT_MS } from './edge-trial-run-fixture.ts';

describe('the ends of today\'s messages when the page is read', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(TRIAL_SENT_AT_MS);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('are the deadline for a message that lapsed in silence, however late the reading', () => {
        const { ends, record } = followSentMessage();

        vi.setSystemTime(TRIAL_SENT_AT_MS + EDGE_TRIAL_TTL_MS + 11_000);
        ends.readOpenHandles();

        expect(record).toMatchObject({ state: 'expired', endedAtMs: TRIAL_SENT_AT_MS + EDGE_TRIAL_TTL_MS });
    });

    it('are not reached by a message that may still be confirmed', () => {
        const { ends, record } = followSentMessage();

        vi.setSystemTime(TRIAL_SENT_AT_MS + EDGE_TRIAL_TTL_MS - 1);
        ends.readOpenHandles();

        expect(record).toMatchObject({ state: 'transport-accepted', endedAtMs: undefined });
    });
});

/** A message of the page's own delivery registry, sent and not yet confirmed. */
function followSentMessage() {
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: () => {}
    });
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        toPeerId: 'b',
        route: { topicId: 'room.edge.data', resourceId: 'r', contextId: 'trial' },
        typeId: 'edge.trial.data.v1',
        resource: { key: 'a-1' },
        options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: EDGE_TRIAL_TTL_MS }
    });
    const record = createTrialSend({ state: 'open', endedAtMs: undefined });
    const ends = new TodaySendEnds();
    ends.follow(record, registry.open({ message, carrier: 'ws', readDeadlineEpochMs: Date.now }));
    const sent: ALDeliverySettlement = {
        kind: 'attempt-settled',
        msgId: message.id.msgId,
        traceId: message.id.traceId,
        carrier: 'ws',
        atMs: Date.now(),
        attemptId: 'attempt-1',
        outcome: 'sent',
        submissionAttempted: true,
        detail: undefined,
        willRetry: false
    };
    registry.record(sent);
    return { ends, record };
}
