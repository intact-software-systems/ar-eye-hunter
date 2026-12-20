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
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundCommitConflictCount } from '@shared/alm/outbound/admission/commit-fences/al-outbound-commit-conflicts.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_WORK_LEASE_MS, toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    holdOutboundClaims,
    loseOutboundCommitAttempts,
    runOutboundWorkTask
} from '../../outbound-runtime-test-fixture.ts';

const DEQUEUE_TYPE = 'WS_OUTBOX';
/** Far past the lease, so only the lease, or the claim's loss, can end the hold. */
const TTL_MS = 6 * AL_OUTBOUND_WORK_LEASE_MS;

/** A dequeued row whose authority holds it, claimed by one batch of its lane. */
interface HeldDequeue {
    readonly outbox: InMemoryQueueBox;
    readonly entry: ResourceEntry;
    readonly claimedAtMs: number;
    /** When each renewal of the lane's claims ran. */
    readonly renewedAtMs: number[];
    /** How many times the hold read its authority. */
    authorityReads(): number;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('an outbound claim its work loop renews', () => {
    it('holds a dequeued row its authority holds until its first lease end, although the claim was renewed', async () => {
        const held = await startHeldDequeue('held-renewed');

        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS - 200);
        const reserved = await held.outbox.getItem(held.entry.key);
        await vi.advanceTimersByTimeAsync(400);
        const released = await held.outbox.getItem(held.entry.key);

        expect({
            renewedAfterMs: held.renewedAtMs.map((atMs) => atMs - held.claimedAtMs),
            reserved: reserved?.status,
            released: released?.status,
            readyAfterMs: released?.dequeueAudit.nextTs === undefined
                ? undefined
                : released.dequeueAudit.nextTs.epochMilliseconds - held.claimedAtMs
        }).toEqual({
            renewedAfterMs: [AL_OUTBOUND_WORK_LEASE_MS / 2],
            reserved: EntityStatus.RESERVED,
            released: EntityStatus.RETRY,
            readyAfterMs: AL_OUTBOUND_WORK_LEASE_MS
        });
    });

    it('stops holding a dequeued row once its renewal finds the claim lost, and releases nothing', async () => {
        const held = await startHeldDequeue('held-lost');
        const taken = await held.outbox.getItem(held.entry.key);
        await held.outbox.releaseEntries([{ entry: taken!, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);

        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 + 100);
        const readsAtLoss = held.authorityReads();
        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS);

        expect({
            readsSinceLoss: held.authorityReads() - readsAtLoss,
            status: (await held.outbox.getItem(held.entry.key))?.status
        }).toEqual({ readsSinceLoss: 0, status: EntityStatus.COMPLETED });
    });

    it('aborts a prepared send in flight once its renewal finds the claim lost', async () => {
        const stores = createDefaultOutboundTestStores();
        const sendSignals: AbortSignal[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ peer: 'receiver' }]
            }),
            sendPreparedMessage: (_prepared, _phase, lifecycle) => {
                sendSignals.push(lifecycle.signal);
                return new Promise((resolve) => {
                    lifecycle.signal.addEventListener(
                        'abort',
                        () => resolve({ status: 'cancelled', submissionAttempted: false, reason: 'The claim was lost.' }),
                        { once: true }
                    );
                });
            }
        });
        await runtime.enqueueIfAbsent(createOutboundMessage('send-lost', { ttlMs: TTL_MS }));
        void runOutboundWorkTask(runtime);
        await vi.waitFor(() => expect(sendSignals).toHaveLength(1));
        const reserved = await stores.workQueue.readWorkPage({
            typeId: toALOutboundWorkType(stores.admissionStore.namespace),
            status: EntityStatus.RESERVED,
            maxToRead: 1,
            order: 'key',
            cursor: null
        });
        await stores.workQueue.releaseEntries(
            reserved.entries.map((entry) => ({ entry, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }))
        );

        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 - 100);
        const beforeRenewal = sendSignals[0].aborted;
        await vi.advanceTimersByTimeAsync(200);

        expect({ reserved: reserved.entries.length, beforeRenewal, afterRenewal: sendSignals[0].aborted })
            .toEqual({ reserved: 1, beforeRenewal: false, afterRenewal: true });
    });

    it.each<LostPreparedSendStage>(['in-carrier', 'before-carrier'])(
        'states a prepared send its lost claim aborted %s as cancelled, not retried by its lost owner, and releases nothing',
        async (stage) => {
            const lost = await startLostPreparedSend(`send-lost-${stage}`, stage);

            expect({
                settled: lost.settlements.filter((settlement) => settlement.kind === 'attempt-settled').map((settlement) => ({
                    outcome: settlement.outcome,
                    detail: settlement.detail,
                    willRetry: settlement.willRetry
                })),
                drain: lost.drains.map((drain) => ({ completed: drain.completedCount, lost: drain.lostClaimCount })).at(-1),
                status: (await lost.readRow())?.status
            }).toEqual({
                settled: [{
                    outcome: 'cancelled',
                    detail: 'The claim of its work row was lost (taken over, ended or expired): this owner does not run it again.',
                    willRetry: false
                }],
                drain: { completed: 0, lost: 1 },
                status: EntityStatus.COMPLETED
            });
        }
    );

    // Completing the row elsewhere only makes the renewal lose the claim: no other owner claims a watched lane's rows, so
    // the row stands for one no later claim of the lane takes.
    it('watches the deadline of a prepared send its lost claim aborted, and states it once when no claim takes the row', async () => {
        const lost = await startLostPreparedSend('send-lost-watch', 'in-carrier');

        await vi.advanceTimersByTimeAsync(TTL_MS + 1_000);

        expect(lost.settlements.map((settlement) => settlement.kind)).toEqual(['attempt-started', 'attempt-settled', 'expired']);
    });

    it('watches the deadline of a dequeued row whose hold its lost claim ended, and states it once', async () => {
        const settlements: ALDeliverySettlement[] = [];
        const held = await startHeldDequeue('held-lost-watch', (settlement) => settlements.push(settlement));
        const taken = await held.outbox.getItem(held.entry.key);
        await held.outbox.releaseEntries([{ entry: taken!, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);

        await vi.advanceTimersByTimeAsync(TTL_MS + 1_000);

        // The hold's one `not-ready` is stated as it starts, before the claim is lost.
        expect(settlements.map((settlement) => settlement.kind)).toEqual(['attempt-settled', 'expired']);
    });
});

describe('a prepared send whose claim is lost by its row\'s end', () => {
    it.each([
        { case: 'expired before its first renewal', ttlMs: AL_OUTBOUND_WORK_LEASE_MS / 2 - 100 },
        { case: 'ending within the span its renewal asks the row to outlive', ttlMs: AL_OUTBOUND_WORK_LEASE_MS + 2_000 }
    ])('states the message expired once, with its row $case', async ({ ttlMs }) => {
        const stores = createDefaultOutboundTestStores();
        const settlements: ALDeliverySettlement[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            settlements: (settlement) => settlements.push(settlement),
            planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ peer: 'receiver' }] }),
            sendPreparedMessage: (_prepared, _phase, lifecycle) =>
                new Promise((resolve) => {
                    // The carrier's own expiry answers a little after the deadline, as on a busy event loop.
                    setTimeout(
                        () => resolve({ status: 'failed', submissionAttempted: true, reason: 'The carrier expired the send.' }),
                        Math.max(0, (lifecycle.expiresAtMs ?? 0) - Date.now()) + 300
                    );
                    lifecycle.signal.addEventListener(
                        'abort',
                        () => resolve({ status: 'cancelled', submissionAttempted: false, reason: 'The send was aborted.' }),
                        { once: true }
                    );
                })
        });
        await runtime.enqueueIfAbsent(createOutboundMessage('expired-in-flight', { ttlMs }));
        const drained = runOutboundWorkTask(runtime);
        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS * 3);
        await drained;

        expect(settlements.filter((settlement) => settlement.kind === 'expired')).toHaveLength(1);
    });
});

// The outbound row ends at the message's deadline. A renewal is refused once its lease end plus half a lease reaches it
// (ruling 10), so a send still in flight is cancelled between one and a half leases and one lease before the deadline:
// with a 22 s lifetime the renewal at 10 s is refused (12 s before), with 25.001 s the one at 15 s (10.001 s before).
describe('a prepared send in flight whose claim renewal stops before its deadline', () => {
    it.each([
        { ttlMs: 2 * AL_OUTBOUND_WORK_LEASE_MS + 2_000, abortedAtMs: AL_OUTBOUND_WORK_LEASE_MS },
        { ttlMs: 2 * AL_OUTBOUND_WORK_LEASE_MS + AL_OUTBOUND_WORK_LEASE_MS / 2 + 1, abortedAtMs: 3 * AL_OUTBOUND_WORK_LEASE_MS / 2 },
        { ttlMs: 2 * AL_OUTBOUND_WORK_LEASE_MS + AL_OUTBOUND_WORK_LEASE_MS / 2 - 1, abortedAtMs: AL_OUTBOUND_WORK_LEASE_MS }
    ])('is cancelled $abortedAtMs ms after its claim when its message lives $ttlMs ms', async ({ ttlMs, abortedAtMs }) => {
        const stores = createDefaultOutboundTestStores();
        const abortsAtMs: number[] = [];
        const claimedAtMs = Date.now();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ peer: 'receiver' }] }),
            sendPreparedMessage: (_prepared, _phase, lifecycle) =>
                new Promise((resolve) => {
                    lifecycle.signal.addEventListener('abort', () => {
                        abortsAtMs.push(Date.now() - claimedAtMs);
                        resolve({ status: 'cancelled', submissionAttempted: false, reason: 'The send was aborted.' });
                    }, { once: true });
                })
        });
        await runtime.enqueueIfAbsent(createOutboundMessage('cancelled-before-deadline', { ttlMs }));
        const drained = runOutboundWorkTask(runtime);
        await vi.advanceTimersByTimeAsync(ttlMs + AL_OUTBOUND_WORK_LEASE_MS);
        await drained;

        // A later claim of the row, once its lapsed lease ends, is cancelled again by its own refused renewal.
        expect({
            firstAbortAtMs: abortsAtMs[0],
            beforeDeadlineMs: ttlMs - abortsAtMs[0]
        }).toEqual({
            firstAbortAtMs: abortedAtMs,
            beforeDeadlineMs: expect.toSatisfy(
                (ms: number) => ms > AL_OUTBOUND_WORK_LEASE_MS && ms <= 3 * AL_OUTBOUND_WORK_LEASE_MS / 2
            )
        });
    });
});

describe('a dequeued row whose claim its work loop renewed before the row committed', () => {
    it.each([
        { case: 'once', authorizedAfterMs: AL_OUTBOUND_WORK_LEASE_MS / 2 + 1_000, renewals: 1 },
        { case: 'twice', authorizedAfterMs: AL_OUTBOUND_WORK_LEASE_MS + 1_000, renewals: 2 }
    ])('commits once against its renewed row when the claim was renewed $case', async ({ authorizedAfterMs, renewals }) => {
        const gated = await startGatedDequeue('renewed-commit');

        await vi.advanceTimersByTimeAsync(authorizedAfterMs);
        gated.authorize();
        await gated.settle();

        expect(await gated.readOutcome()).toEqual({
            renewals,
            conflicts: [],
            attemptsStarted: 1,
            status: EntityStatus.COMPLETED,
            attempts: 1
        });
    });

    it('commits on its own conflict retry when a renewal lands between the dispatch read and its commit', async () => {
        const gated = await startGatedDequeue('renewed-between-read-and-commit');
        const commitReached = Promise.withResolvers<void>();
        const renewed = Promise.withResolvers<void>();
        const commitBundle = gated.stores.admissionStore.commitBundle.bind(gated.stores.admissionStore);
        let commits = 0;
        vi.spyOn(gated.stores.admissionStore, 'commitBundle').mockImplementation(async (bundle, observation) => {
            commits += 1;
            if (commits === 1) {
                commitReached.resolve();
                await renewed.promise;
            }
            return await commitBundle(bundle, observation);
        });

        gated.authorize();
        await commitReached.promise;
        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 + 10);
        renewed.resolve();
        await gated.settle();

        expect({ commits, ...await gated.readOutcome() }).toEqual({
            commits: 2,
            renewals: 1,
            conflicts: [{ write: 'bundle', fence: 'canonical-fact', count: 1 }],
            attemptsStarted: 1,
            status: EntityStatus.COMPLETED,
            attempts: 1
        });
    });

    it('waits for a renewal the store applied but has not answered before its commit reads the row', async () => {
        const gated = await startGatedDequeue('renewal-answer-in-flight');
        const applied = Promise.withResolvers<void>();
        const answer = Promise.withResolvers<void>();
        const renewReservations = gated.outbox.renewReservations.bind(gated.outbox);
        gated.outbox.renewReservations = async (observed, outliveTs) => {
            const renewed = await renewReservations(observed, outliveTs);
            applied.resolve();
            await answer.promise;
            return renewed;
        };

        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 + 10);
        await applied.promise;
        gated.authorize();
        await vi.advanceTimersByTimeAsync(1_000);
        const whileAnswerHeld = await gated.readOutcome();
        answer.resolve();
        await gated.settle();

        expect({ whileAnswerHeld, settled: await gated.readOutcome() }).toEqual({
            whileAnswerHeld: { renewals: 1, conflicts: [], attemptsStarted: 0, status: EntityStatus.RESERVED, attempts: 1 },
            settled: {
                renewals: 1,
                conflicts: [],
                attemptsStarted: 1,
                status: EntityStatus.COMPLETED,
                attempts: 1
            }
        });
    });

    it('keeps the attempt identity of its first reservation after a renewal', async () => {
        const gated = await startGatedDequeue('renewed-identity');
        const claimed = await gated.outbox.getItem(gated.entry.key);

        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 + 1_000);
        const renewedRow = await gated.outbox.getItem(gated.entry.key);
        gated.authorize();
        await gated.settle();

        const [started] = gated.settlements.filter((settlement) => settlement.kind === 'attempt-started');
        expect({
            renewedStart: renewedRow?.dequeueAudit.startTs?.equals(claimed!.dequeueAudit.startTs!),
            attemptId: started?.attemptId
        }).toEqual({
            renewedStart: false,
            attemptId: expect.stringContaining(encodeURIComponent(claimed!.dequeueAudit.startTs!.toString()))
        });
    });

    it('refuses the commit of a claim another owner re-claimed before its renewal found it lost', async () => {
        const gated = await startGatedDequeue('reclaimed-before-renewal');
        const claimed = await gated.outbox.getItem(gated.entry.key);
        await gated.outbox.releaseEntries([{ entry: claimed!, disposition: { status: EntityStatus.RETRY, delayMs: 1 } }]);
        await vi.advanceTimersByTimeAsync(1);
        const [reclaimed] = [...(await gated.outbox.reserveEntries({
            typeIds: new Set([DEQUEUE_TYPE]),
            statusIds: new Set([EntityStatus.RETRY]),
            reservationInput: { maxToReserve: 1, maxAttempts: 10 },
            observedEntries: undefined
        })).values()];

        gated.authorize();
        await gated.settle();
        const outcome = await gated.readOutcome();

        expect({ conflicts: outcome.conflicts, row: await gated.outbox.getItem(gated.entry.key) }).toEqual({
            conflicts: [{ write: 'bundle', fence: 'canonical-fact', count: expect.any(Number) }],
            row: reclaimed
        });
    });
});

describe('a retained pending admission whose claim its work loop renewed before its replay committed', () => {
    it('commits the replay once against its renewed row', async () => {
        const stores = createDefaultOutboundTestStores();
        loseOutboundCommitAttempts(stores.admissionStore);
        const claims = holdOutboundClaims(stores);
        const authority = Promise.withResolvers<void>();
        const settlements: ALDeliverySettlement[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            settlements: (settlement) => settlements.push(settlement),
            readPendingAdmissionAuthority: async () => {
                await authority.promise;
                return { status: 'authorized' };
            },
            planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ peer: 'receiver' }] }),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const admitted = await runWhileClockSteps(runtime.enqueueIfAbsent(createOutboundMessage('renewed-replay', { ttlMs: TTL_MS })));
        const lostBeforeReplay = stores.admissionStore.getCommitConflictCounts();
        await runWhileClockSteps(claims.release(runtime));
        const replayed = runOutboundWorkTask(runtime);

        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 + 1_000);
        authority.resolve();
        await runWhileClockSteps(replayed);

        expect({
            admitted: admitted.verdict.kind,
            conflictsInReplay: stores.admissionStore.getCommitConflictCounts().filter((count) =>
                !lostBeforeReplay.some((before) => before.fence === count.fence && before.count === count.count)
            ),
            replays: settlements.filter((settlement) => settlement.kind === 'admission').map((settlement) => settlement.verdict.kind)
        }).toEqual({ admitted: 'pending', conflictsInReplay: [], replays: ['admitted'] });
    });
});

/** Steps the clock 1 ms at a time until `pending` settles: commit conflict retries wait on timers. */
async function runWhileClockSteps<T>(pending: Promise<T>): Promise<T> {
    let settled = false;
    void pending.finally(() => {
        settled = true;
    }).catch(() => undefined);
    for (let step = 0; !settled && step < 1_000; step += 1) {
        await vi.advanceTimersByTimeAsync(1);
    }
    return await pending;
}

/** A dequeued row claimed by one batch of its lane, whose authority holds it until the test authorizes it. */
interface GatedDequeue {
    readonly outbox: InMemoryQueueBox;
    readonly stores: ReturnType<typeof createDefaultOutboundTestStores>;
    readonly entry: ResourceEntry;
    readonly settlements: ALDeliverySettlement[];
    authorize(): void;
    /** Runs the clock in small steps until the batch that claimed the row ends: a commit conflict's retry waits on it. */
    settle(): Promise<void>;
    readOutcome(): Promise<{
        renewals: number;
        conflicts: readonly ALOutboundCommitConflictCount[];
        attemptsStarted: number;
        status: EntityStatus | undefined;
        attempts: number | undefined;
    }>;
}

async function startGatedDequeue(text: string): Promise<GatedDequeue> {
    const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    const stores = createDefaultOutboundTestStores(outbox);
    const settlements: ALDeliverySettlement[] = [];
    const authority = Promise.withResolvers<void>();
    let renewals = 0;
    const renewReservations = outbox.renewReservations.bind(outbox);
    outbox.renewReservations = async (observed, outliveTs) => {
        renewals += 1;
        return await renewReservations(observed, outliveTs);
    };
    const runtime = createDefaultOutboundTestRuntime({
        outbox,
        stores,
        settlements: (settlement) => settlements.push(settlement),
        dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDefaultALOutboundDequeueResilience() },
        readDequeuedAdmissionAuthority: async () => {
            await authority.promise;
            return { status: 'authorized' };
        },
        planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ peer: 'receiver' }] }),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: { topicId: 'chat', resourceId: text, contextId: 'conversation-1' },
        toPeerId: 'peer-1',
        typeId: 'chat.private-text.v1',
        resource: { text },
        options: { ttlMs: TTL_MS }
    });
    const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant());
    await outbox.enqueueIfAbsent(entry);
    const drained = runOutboundWorkTask(runtime);
    await vi.waitFor(async () => expect((await outbox.getItem(entry.key))?.status).toBe(EntityStatus.RESERVED));
    return {
        outbox,
        stores,
        entry,
        settlements,
        authorize: () => authority.resolve(),
        settle: async () => await runWhileClockSteps(drained),
        readOutcome: async () => {
            const row = await outbox.getItem(entry.key);
            return {
                renewals,
                conflicts: stores.admissionStore.getCommitConflictCounts(),
                attemptsStarted: settlements.filter((settlement) => settlement.kind === 'attempt-started').length,
                status: row?.status,
                attempts: row?.dequeueAudit.attempts
            };
        }
    };
}

async function startHeldDequeue(
    text: string,
    settlements: (settlement: ALDeliverySettlement) => void = () => undefined
): Promise<HeldDequeue> {
    const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    const renewedAtMs: number[] = [];
    let authorityReads = 0;
    const renewReservations = outbox.renewReservations.bind(outbox);
    outbox.renewReservations = async (observed, outliveTs) => {
        renewedAtMs.push(Date.now());
        return await renewReservations(observed, outliveTs);
    };
    const runtime = createDefaultOutboundTestRuntime({
        outbox,
        stores: createDefaultOutboundTestStores(outbox),
        settlements,
        dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDefaultALOutboundDequeueResilience() },
        readDequeuedAdmissionAuthority: async () => {
            authorityReads += 1;
            return { status: 'not-ready', reason: 'RTC room transport is halted', retryAfterMs: 50 };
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
        route: { topicId: 'chat', resourceId: text, contextId: 'conversation-1' },
        toPeerId: 'peer-1',
        typeId: 'chat.private-text.v1',
        resource: { text },
        options: { ttlMs: TTL_MS }
    });
    const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant());
    await outbox.enqueueIfAbsent(entry);
    const claimedAtMs = Date.now();
    await runOutboundWorkTask(runtime);
    return { outbox, entry, claimedAtMs, renewedAtMs, authorityReads: () => authorityReads };
}

/** Where the claim's loss reaches the attempt: in its carrier's send, or in the read before the carrier runs. */
type LostPreparedSendStage = 'in-carrier' | 'before-carrier';

interface LostPreparedSend {
    readonly settlements: ALDeliverySettlement[];
    readonly drains: Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'effect-drain'; }>[];
    readRow(): Promise<ResourceEntry | undefined>;
}

/**
 * A prepared send in flight, held at `stage`, whose carrier answers `cancelled` once its signal aborts, as a carrier
 * does; another owner completes its row, and the lane's renewal finds the claim lost.
 */
async function startLostPreparedSend(text: string, stage: LostPreparedSendStage): Promise<LostPreparedSend> {
    const stores = createDefaultOutboundTestStores();
    const guardRead = Promise.withResolvers<void>();
    if (stage === 'in-carrier') {
        guardRead.resolve();
    }
    const readSendGuards = stores.admissionStore.readSendGuards.bind(stores.admissionStore);
    let guardsRead = false;
    vi.spyOn(stores.admissionStore, 'readSendGuards').mockImplementation(async (message, kind) => {
        guardsRead = true;
        await guardRead.promise;
        return await readSendGuards(message, kind);
    });
    const settlements: ALDeliverySettlement[] = [];
    const drains: Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'effect-drain'; }>[] = [];
    let started = false;
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        settlements: (settlement) => settlements.push(settlement),
        diagnostics: (event) => {
            if (event.kind === 'effect-drain') {
                drains.push(event);
            }
        },
        planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ peer: 'receiver' }] }),
        sendPreparedMessage: (_prepared, _phase, lifecycle) => {
            started = true;
            return new Promise((resolve) => {
                lifecycle.signal.addEventListener(
                    'abort',
                    () => resolve({ status: 'cancelled', submissionAttempted: false, reason: 'RTC transport owner was disposed.' }),
                    { once: true }
                );
            });
        }
    });
    await runtime.enqueueIfAbsent(createOutboundMessage(text, { ttlMs: TTL_MS }));
    const drained = runOutboundWorkTask(runtime);
    await vi.waitFor(() => expect(stage === 'in-carrier' ? started : guardsRead).toBe(true));
    const reserved = await stores.workQueue.readWorkPage({
        typeId: toALOutboundWorkType(stores.admissionStore.namespace),
        status: EntityStatus.RESERVED,
        maxToRead: 1,
        order: 'key',
        cursor: null
    });
    const [entry] = reserved.entries;
    await stores.workQueue.releaseEntries([{ entry, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);
    await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS / 2 + 100);
    guardRead.resolve();
    await drained;
    return { settlements, drains, readRow: () => stores.workQueue.getItem(entry.key) };
}
