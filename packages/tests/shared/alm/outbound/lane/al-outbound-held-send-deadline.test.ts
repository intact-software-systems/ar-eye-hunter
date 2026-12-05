import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALStoreDurability } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundMessageRuntime,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    conflictOutboundCommitAttempts,
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    createVolatileOutboundTestStores,
    enqueueOutboundOrThrow,
    runOutboundWorkTask
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';

const TTL_MS = 1_000;
const RETRY_AFTER_MS = 50;
const DEQUEUE_TYPE = 'WS_OUTBOX';
const NOT_READY = {
    status: 'not-ready',
    submissionAttempted: false,
    reason: 'No carrier lane yet',
    retryAfterMs: RETRY_AFTER_MS
} as const;

type HeldSendExpired = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'held-send-expired'; }>;

interface HeldSendOwnerInput {
    readonly lane: ALStoreDurability;
    readonly isReady?: () => boolean;
    readonly sharesDurableWork?: boolean;
    readonly readPendingAdmissionAuthority?: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['readPendingAdmissionAuthority'];
    /** Answers each attempt in place of the `not-ready`-until-`isReady` carrier. */
    readonly sendPreparedMessage?: () => Promise<ALOutboundPreparedSendResult>;
    readonly copies?: number;
    readonly workNowMs?: () => number;
}

/** An owner whose carrier answers `not-ready` until `isReady`, with its settlements and held-send diagnostics collected. */
function openHeldSendOwner(input: HeldSendOwnerInput) {
    const settlements: ALDeliverySettlement[] = [];
    const diagnostics: HeldSendExpired[] = [];
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        volatileStores: input.lane === 'volatile' ? createVolatileOutboundTestStores() : undefined,
        sharesDurableWork: input.sharesDurableWork,
        settlements: (settlement) => settlements.push(settlement),
        diagnostics: (event) => {
            if (event.kind === 'held-send-expired') {
                diagnostics.push(event);
            }
        },
        readPendingAdmissionAuthority: input.readPendingAdmissionAuthority,
        workNowMs: input.workNowMs,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: input.lane,
            preparedMessages: Array.from({ length: input.copies ?? 1 }, (_, index) => ({ peer: `receiver-${String(index)}` }))
        }),
        sendPreparedMessage: input.sendPreparedMessage ??
            (async () => input.isReady?.() === true ? { status: 'sent', submissionAttempted: true } : NOT_READY)
    });
    return {
        runtime,
        stores,
        expiries: (msgId: string) => settlements.filter((settlement) => settlement.kind === 'expired' && settlement.msgId === msgId),
        cancels: (msgId: string) => settlements.filter((settlement) => settlement.kind === 'cancelled' && settlement.msgId === msgId),
        sent: (msgId: string) =>
            settlements.filter((settlement) => settlement.kind === 'attempt-settled' && settlement.msgId === msgId && settlement.outcome === 'sent'),
        diagnostics: () => [...diagnostics]
    };
}

function toHeldSendExpired(
    lane: ALStoreDurability,
    msgId: string,
    effectKind: HeldSendExpired['effectKind'],
    deadlineAtMs: number
): HeldSendExpired {
    return {
        kind: 'held-send-expired',
        lane,
        msgId,
        effectKind,
        deadlineAtMs,
        traceId: expect.any(String),
        corrId: expect.any(String)
    };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('a held send at its deadline', () => {
    it.each(['durable', 'volatile'] as const)(
        'a send held to its deadline is stated expired at the deadline with nothing read (%s lane)',
        async (lane) => {
            const owner = openHeldSendOwner({ lane });
            const message = createOutboundMessage(`held-${lane}`, { ttlMs: TTL_MS });
            const deadlineAtMs = message.constraints!.expiresAtMs!;

            await enqueueOutboundOrThrow(owner.runtime, message);
            await vi.advanceTimersByTimeAsync(deadlineAtMs - 1 - Date.now());

            expect(owner.expiries(message.id.msgId)).toEqual([]);
            expect(owner.diagnostics()).toEqual([]);

            await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS);

            expect(owner.expiries(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'expired', lane })]);
            expect(owner.diagnostics()).toEqual([toHeldSendExpired(lane, message.id.msgId, 'send-prepared', deadlineAtMs)]);
            expect(owner.sent(message.id.msgId)).toEqual([]);
        }
    );

    it('a held send whose next attempt is in flight across its deadline is stated expired once, with the diagnostic', async () => {
        let attempts = 0;
        const owner = openHeldSendOwner({
            lane: 'durable',
            sendPreparedMessage: async () => {
                attempts += 1;
                if (attempts === 1) {
                    return NOT_READY;
                }
                await new Promise((resolve) => setTimeout(resolve, TTL_MS));
                return { status: 'sent', submissionAttempted: true };
            }
        });
        const message = createOutboundMessage('held-in-flight', { ttlMs: TTL_MS });
        const deadlineAtMs = message.constraints!.expiresAtMs!;

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(3 * TTL_MS);

        expect(attempts).toBe(2);
        expect(owner.expiries(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'expired', lane: 'durable' })]);
        expect(owner.diagnostics()).toEqual([toHeldSendExpired('durable', message.id.msgId, 'send-prepared', deadlineAtMs)]);
    });

    it('a held send whose in-flight attempt is sent just before its deadline states no expiry', async () => {
        let attempts = 0;
        const owner = openHeldSendOwner({
            lane: 'durable',
            sendPreparedMessage: async () => {
                attempts += 1;
                if (attempts === 1) {
                    return NOT_READY;
                }
                // Sent 1 ms before the deadline: the row was under this attempt from well before it.
                const sentAtMs = deadlineAtMs - 1;
                await new Promise((resolve) => setTimeout(resolve, sentAtMs - Date.now()));
                return { status: 'sent', submissionAttempted: true };
            }
        });
        const message = createOutboundMessage('held-then-sent-late', { ttlMs: TTL_MS });
        const deadlineAtMs = message.constraints!.expiresAtMs!;

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(3 * TTL_MS);

        expect(owner.sent(message.id.msgId)).toHaveLength(1);
        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });

    it('a message whose two copies are held to its deadline is stated expired once, with one diagnostic', async () => {
        const owner = openHeldSendOwner({ lane: 'durable', copies: 2 });
        const message = createOutboundMessage('held-copies', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);

        expect(owner.expiries(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'expired', lane: 'durable' })]);
        expect(owner.diagnostics()).toEqual([
            toHeldSendExpired('durable', message.id.msgId, 'send-prepared', message.constraints!.expiresAtMs!)
        ]);
    });

    it('a send whose attempts fail and retry is stated expired at its deadline, with the diagnostic', async () => {
        const owner = openHeldSendOwner({
            lane: 'durable',
            sendPreparedMessage: async () => ({ status: 'failed', submissionAttempted: true, reason: 'Carrier refused' })
        });
        const message = createOutboundMessage('failing', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);

        expect(owner.expiries(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'expired', lane: 'durable' })]);
        expect(owner.diagnostics()).toEqual([
            toHeldSendExpired('durable', message.id.msgId, 'send-prepared', message.constraints!.expiresAtMs!)
        ]);
    });

    it('a held send whose next attempt throws and whose retry backoff spans the deadline is stated expired once, with the diagnostic', async () => {
        let attempts = 0;
        const owner = openHeldSendOwner({
            lane: 'durable',
            sendPreparedMessage: async () => {
                attempts += 1;
                if (attempts === 1) {
                    return NOT_READY;
                }
                throw new Error('Carrier threw');
            }
        });
        const message = createOutboundMessage('held-then-thrown', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(3 * TTL_MS);

        expect(attempts).toBeGreaterThan(1);
        expect(owner.expiries(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'expired', lane: 'durable' })]);
        expect(owner.diagnostics()).toEqual([
            toHeldSendExpired('durable', message.id.msgId, 'send-prepared', message.constraints!.expiresAtMs!)
        ]);
    });

    it('a held send whose attempt throws once and whose retry is sent before the deadline states no expiry', async () => {
        let attempts = 0;
        const owner = openHeldSendOwner({
            lane: 'durable',
            sendPreparedMessage: async () => {
                attempts += 1;
                if (attempts === 1) {
                    return NOT_READY;
                }
                if (attempts === 2) {
                    throw new Error('Carrier threw');
                }
                return { status: 'sent', submissionAttempted: true };
            }
        });
        const message = createOutboundMessage('thrown-then-sent', { ttlMs: 10 * TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(20 * TTL_MS);

        expect(owner.sent(message.id.msgId)).toHaveLength(1);
        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });

    it('the watch reads the lane\'s work clock', async () => {
        const WORK_CLOCK_LEAD_MS = 200;
        const owner = openHeldSendOwner({ lane: 'durable', workNowMs: () => Date.now() + WORK_CLOCK_LEAD_MS });
        const message = createOutboundMessage('held-work-clock', { ttlMs: TTL_MS });
        const deadlineAtMs = message.constraints!.expiresAtMs!;

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(deadlineAtMs - WORK_CLOCK_LEAD_MS + 1 - Date.now());

        expect(owner.diagnostics()).toEqual([toHeldSendExpired('durable', message.id.msgId, 'send-prepared', deadlineAtMs)]);
    });

    it('a held send that leaves before its deadline states no expiry', async () => {
        let ready = false;
        const owner = openHeldSendOwner({ lane: 'durable', isReady: () => ready });
        const message = createOutboundMessage('held-then-sent', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(TTL_MS / 2);
        ready = true;
        await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS);
        await runOutboundWorkTask(owner.runtime);

        expect(owner.sent(message.id.msgId)).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(TTL_MS);
        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });

    it('a held send cancelled before its deadline states cancelled and no expiry', async () => {
        const owner = openHeldSendOwner({ lane: 'durable' });
        const message = createOutboundMessage('held-then-cancelled', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        owner.runtime.cancel(message.id.msgId, message.id.traceId);
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);

        expect(owner.cancels(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'cancelled' })]);
        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });

    it('a held send handed over before its deadline states no expiry on the lane it left', async () => {
        const owner = openHeldSendOwner({ lane: 'durable' });
        const message = createOutboundMessage('held-then-handed-over', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await owner.runtime.handOver(message.id.msgId);
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);

        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });

    it('a retained admission held by its authority is stated expired at its deadline', async () => {
        const owner = openHeldSendOwner({
            lane: 'durable',
            readPendingAdmissionAuthority: async () => ({
                status: 'not-ready',
                reason: 'Not yet in sync',
                retryAfterMs: RETRY_AFTER_MS
            })
        });
        const message = createOutboundMessage('held-admission', { ttlMs: TTL_MS });
        conflictOutboundCommitAttempts(owner.stores.admissionStore);

        const enqueued = owner.runtime.enqueueIfAbsent(message);
        // The commit's retries back off on the faked timers; the retained admission is held once they end.
        await vi.advanceTimersByTimeAsync(TTL_MS / 2);
        expect((await enqueued).verdict.kind).toBe('pending');
        expect(owner.expiries(message.id.msgId)).toEqual([]);
        await vi.advanceTimersByTimeAsync(TTL_MS);

        expect(owner.expiries(message.id.msgId)).toEqual([expect.objectContaining({ kind: 'expired', lane: 'durable' })]);
        expect(owner.diagnostics()).toEqual([
            toHeldSendExpired('durable', message.id.msgId, 'admit-message', message.constraints!.expiresAtMs!)
        ]);
    });

    it('a dequeued row held by its authority is stated expired at its deadline', async () => {
        const settlements: ALDeliverySettlement[] = [];
        const diagnostics: HeldSendExpired[] = [];
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            stores: createDefaultOutboundTestStores(outbox),
            dequeue: {
                types: new Set([DEQUEUE_TYPE]),
                resilience: createDefaultALOutboundDequeueResilience()
            },
            readDequeuedAdmissionAuthority: async () => ({
                status: 'not-ready',
                reason: 'RTC room transport is halted',
                retryAfterMs: RETRY_AFTER_MS
            }),
            settlements: (settlement) => settlements.push(settlement),
            diagnostics: (event) => {
                if (event.kind === 'held-send-expired') {
                    diagnostics.push(event);
                }
            },
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ peer: 'receiver' }]
            }),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'chat', resourceId: 'held-dequeue', contextId: 'conversation-1' },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: { text: 'held-dequeue' },
            options: { ttlMs: TTL_MS }
        });
        await outbox.enqueueIfAbsent(
            QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant())
        );

        const batch = runOutboundWorkTask(runtime);
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);
        await batch;

        expect(settlements.filter((settlement) => settlement.kind === 'expired')).toEqual([
            expect.objectContaining({ kind: 'expired', msgId: message.id.msgId, lane: 'durable' })
        ]);
        expect(diagnostics).toEqual([
            toHeldSendExpired('durable', message.id.msgId, 'dequeue-message', message.constraints!.expiresAtMs!)
        ]);
    });

    it('a disposed runtime states nothing at a held send\'s deadline', async () => {
        const owner = openHeldSendOwner({ lane: 'durable' });
        const message = createOutboundMessage('held-then-disposed', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await owner.runtime.dispose();
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);

        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });

    it('a runtime whose durable work is shared states no expiry for a row it released', async () => {
        const owner = openHeldSendOwner({ lane: 'durable', sharesDurableWork: true });
        const message = createOutboundMessage('held-shared', { ttlMs: TTL_MS });

        await enqueueOutboundOrThrow(owner.runtime, message);
        await vi.advanceTimersByTimeAsync(2 * TTL_MS);

        expect(owner.expiries(message.id.msgId)).toEqual([]);
        expect(owner.diagnostics()).toEqual([]);
    });
});
