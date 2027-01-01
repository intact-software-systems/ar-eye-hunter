import { describe, expect, it } from 'vitest';

import { computeALOutboundAttemptDeadline } from '@shared/alm/outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts';
import { toALOutboundNarrowResendWindow } from '@shared/alm/outbound/narrow-resend/to-al-outbound-narrow-resend-window.ts';

const FIRST_COPY_LEFT_AT_MS = 70_000;

describe('the windows of a receipt whose resends wait twice as long each time', () => {
    it.each([
        { firstWaitMs: 500, resends: 3, endsAfterMs: 8_000, resentAtMs: [500, 1_500, 3_500], endAtMs: 8_000 },
        { firstWaitMs: 500, resends: 8, endsAfterMs: 18_000, resentAtMs: [500, 1_500, 3_500, 7_500, 15_500], endAtMs: 18_000 },
        { firstWaitMs: 500, resends: 1, endsAfterMs: 8_000, resentAtMs: [500], endAtMs: 8_000 },
        { firstWaitMs: 3_000, resends: 3, endsAfterMs: 8_000, resentAtMs: [3_000], endAtMs: 8_000 },
        // A try at 16 s, as that of today's times, needs a limit past it.
        { firstWaitMs: 8_000, resends: 8, endsAfterMs: 16_500, resentAtMs: [8_000, 16_000], endAtMs: 16_500 },
        { firstWaitMs: 3_000, resends: 3, endsAfterMs: 30_000, resentAtMs: [3_000, 9_000, 17_000], endAtMs: 30_000 }
    ])('$resends resends at most after $firstWaitMs ms, $endsAfterMs ms in all', ({ firstWaitMs, resends, endsAfterMs, resentAtMs, endAtMs }) => {
        expect(runReceipt({ firstWaitMs, resends, endsAfterMs })).toEqual({ resentAtMs, endAtMs });
    });

    it('leaves a wait for copies that have not left, and an end, as they are', () => {
        const pending = { timeoutMs: 500, attempts: 0, maxAttempts: 3 };
        for (const deadline of [{ kind: 'exhausted' }, { kind: 'wait', next: { attempts: 0, deadlineAtMs: 900 } }] as const) {
            expect(toALOutboundNarrowResendWindow({ deadline, pending, wait: toWait(8_000), nowMs: 400 })).toEqual(deadline);
        }
    });
});

interface ReceiptRun {
    readonly firstWaitMs: number;
    readonly resends: number;
    readonly endsAfterMs: number;
}

/** The times after the first copy left at which nobody having confirmed leads to a resend, and to the end. */
function runReceipt({ firstWaitMs, resends, endsAfterMs }: ReceiptRun) {
    const resentAtMs: number[] = [];
    let pending = { timeoutMs: firstWaitMs, attempts: 0, maxAttempts: resends };
    let nowMs = FIRST_COPY_LEFT_AT_MS + firstWaitMs;
    for (;;) {
        const deadline = toALOutboundNarrowResendWindow({
            deadline: computeALOutboundAttemptDeadline({ budget: pending, held: false, nowMs }),
            pending,
            wait: toWait(endsAfterMs),
            nowMs
        });
        if (deadline.kind === 'exhausted') {
            return { resentAtMs, endAtMs: nowMs - FIRST_COPY_LEFT_AT_MS };
        }
        resentAtMs.push(nowMs - FIRST_COPY_LEFT_AT_MS);
        pending = { ...pending, attempts: deadline.next.attempts };
        nowMs = deadline.next.deadlineAtMs;
    }
}

function toWait(endsAfterMs: number) {
    return { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs };
}
