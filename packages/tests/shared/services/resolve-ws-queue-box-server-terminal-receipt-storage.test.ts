import { describe, expect, it } from 'vitest';

import {
    AL_DELIVERY_REFUSAL_REASONS,
    AL_DELIVERY_SKIPPED_REASONS,
    AL_DELIVERY_UNROUTABLE_REASONS,
    type ALDeliveryAdmissionVerdict,
    type ALDeliveryRefusalReason,
    type ALDeliverySkippedReason,
    type ALDeliveryUnroutableReason
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    resolveWsQueueBoxServerTerminalReceiptStorage,
    type WsQueueBoxServerTerminalReceiptStorage
} from '@shared/services/ws-queue-box-server/receipt/resolve-ws-queue-box-server-terminal-receipt-storage.ts';

const DETAIL = 'the outbox said why';

/** A refusal for a cause that passes can store the row on a later attempt; every other refusal repeats. */
const REFUSALS: Readonly<Record<ALDeliveryRefusalReason, WsQueueBoxServerTerminalReceiptStorage>> = {
    unauthorized: 'lost',
    malformed: 'lost',
    oversized: 'lost',
    unsupported: 'lost',
    'no-leader': 'lost',
    'no-publish-grant': 'lost',
    capacity: 'retry',
    congested: 'retry'
};

const UNROUTABLE: Readonly<Record<ALDeliveryUnroutableReason, WsQueueBoxServerTerminalReceiptStorage>> = {
    'no-route': 'lost',
    'rate-limited': 'retry',
    'circuit-open': 'retry'
};

/** Only a stopping process's skip leaves the row to another attempt. */
const SKIPS: Readonly<Record<ALDeliverySkippedReason, WsQueueBoxServerTerminalReceiptStorage>> = {
    disposed: 'retry',
    'repair-exhausted': 'lost',
    'pending-terminated': 'lost',
    'planner-drop': 'lost',
    'message-ended': 'lost'
};

const OTHER_VERDICTS: readonly (readonly [ALDeliveryAdmissionVerdict, WsQueueBoxServerTerminalReceiptStorage])[] = [
    [{ kind: 'admitted', durable: true, queuedAttempts: 0 }, 'stored'],
    [{ kind: 'duplicate' }, 'stored'],
    [{ kind: 'pending' }, 'retry'],
    [{ kind: 'storage-unavailable', cause: 'transaction-failed', detail: DETAIL }, 'retry'],
    [{ kind: 'failed', detail: DETAIL }, 'retry'],
    [{ kind: 'deferred', reason: 'not-yet-in-sync', detail: DETAIL }, 'lost'],
    [{ kind: 'superseded', detail: DETAIL }, 'lost'],
    [{ kind: 'expired', detail: DETAIL }, 'lost']
];

describe('what the ended work does with the outbox verdict on a terminal receipt', () => {
    it.each(OTHER_VERDICTS)('answers %o with %s', (verdict, storage) => {
        expect(resolveWsQueueBoxServerTerminalReceiptStorage(verdict)).toBe(storage);
    });

    it('retries a refusal, a missing route or a skip only for a cause that passes, and counts every other one lost', () => {
        expect(Object.keys(REFUSALS).sort()).toEqual([...AL_DELIVERY_REFUSAL_REASONS].sort());
        expect(Object.keys(UNROUTABLE).sort()).toEqual([...AL_DELIVERY_UNROUTABLE_REASONS].sort());
        expect(Object.keys(SKIPS).sort()).toEqual([...AL_DELIVERY_SKIPPED_REASONS].sort());

        for (const reason of AL_DELIVERY_REFUSAL_REASONS) {
            expect(resolveWsQueueBoxServerTerminalReceiptStorage({ kind: 'refused', reason, detail: DETAIL }), reason)
                .toBe(REFUSALS[reason]);
        }
        for (const reason of AL_DELIVERY_UNROUTABLE_REASONS) {
            expect(resolveWsQueueBoxServerTerminalReceiptStorage({ kind: 'unroutable', reason, detail: DETAIL }), reason)
                .toBe(UNROUTABLE[reason]);
        }
        for (const reason of AL_DELIVERY_SKIPPED_REASONS) {
            expect(resolveWsQueueBoxServerTerminalReceiptStorage({ kind: 'skipped', reason, detail: DETAIL }), reason)
                .toBe(SKIPS[reason]);
        }
    });
});
