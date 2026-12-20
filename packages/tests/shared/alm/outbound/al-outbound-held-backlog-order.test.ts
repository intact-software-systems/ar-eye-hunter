import { afterEach, expect, it, vi } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundMintingPlan } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundPreparedSendResult
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE } from '@shared/alm/outbound/al-outbound-work-entry.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    OUTBOUND_TEST_SEND_PLANNER,
    runOutboundWorkTask,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

const SESSION_ID = 'session-a';
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
/** Four work pages of one ordered track, as the `buffered-track-drains` cell's 64 rows. */
const BACKLOG = AL_OUTBOUND_WORK_PAGE_SIZE * 4;
/** What one attempt costs on the work clock, so attempts of one batch settle at distinct instants. */
const ATTEMPT_MS = 1;
/** How long the carrier stays not ready: many retry rounds of the whole backlog. */
const HELD_MS = 1_000;
/**
 * A slow runner on the work clock: each admission-store read, and each row a claim reserves, takes this long. A page of
 * held claims then takes about 2 s, as the lane's sender drains measured under a 6x CPU throttle (D1128).
 */
const SLOW_RUNNER = { readMs: 10, reservedRowMs: 80 };

/** A browser session's own durable sends: the minting plan at a first admission, the stored policy on every later plan. */
const SESSION_MINTING_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) =>
    toALOutboundMintingPlan(
        OUTBOUND_TEST_SEND_PLANNER(msg, authority),
        authority === undefined ? 'admission' : 'replan',
        SESSION_ID
    );

afterEach(() => {
    vi.useRealTimers();
});

// D1128: the sender resends a held backlog oldest first (the shape of #1195's `buffered-track-drains` cell).
it('sends a held ordered backlog lowest sequence first once its carrier is ready again', async () => {
    const backlog = await createHeldBacklog(createDefaultOutboundTestStores());

    backlog.carrier.ready = true;
    for (let batch = 0; batch < BACKLOG && backlog.sentSeqs.length < BACKLOG; batch += 1) {
        await runBatchOrWait(backlog.runtime);
    }

    expect(backlog.sentSeqs).toEqual(Array.from({ length: BACKLOG }, (_, index) => index + 1));
});

// D1128's 6x drains: on a slow runner each page of a released backlog was claimed again and again behind its first send.
it('on a slow runner, claims each send of a released ordered backlog at most twice', async () => {
    const stores = createDefaultOutboundTestStores();
    const reservedRows = chargeSlowRunner(stores);
    const backlog = await createHeldBacklog(stores);
    const reservedBeforeRelease = reservedRows.count;

    backlog.carrier.ready = true;
    for (let batch = 0; batch < BACKLOG && backlog.sentSeqs.length < BACKLOG; batch += 1) {
        await runBatchOrWait(backlog.runtime);
    }

    expect(backlog.sentSeqs).toEqual(Array.from({ length: BACKLOG }, (_, index) => index + 1));
    // One claim that holds a send behind the send before it, and one that sends it.
    expect(reservedRows.count - reservedBeforeRelease).toBeLessThanOrEqual(2 * BACKLOG);
});

interface HeldBacklog {
    readonly carrier: { ready: boolean; };
    readonly runtime: ReturnType<typeof createDefaultOutboundTestRuntime>;
    /** Each sent first send's sequence, in send order. */
    readonly sentSeqs: number[];
}

/** One ordered track's backlog, admitted and then held `HELD_MS` by a carrier that is not ready. */
async function createHeldBacklog(stores: OutboundTestStores): Promise<HeldBacklog> {
    vi.useFakeTimers();
    const carrier = { ready: false };
    const sentSeqs: number[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: SESSION_MINTING_PLANNER,
        sendPreparedMessage: async (_prepared, _phase, lifecycle): Promise<ALOutboundPreparedSendResult> => {
            vi.setSystemTime(Date.now() + ATTEMPT_MS);
            if (!carrier.ready) {
                // As an RTC carrier answers a dropped frame (`rtc-outbound-submission.ts`).
                return {
                    status: 'not-ready',
                    submissionAttempted: true,
                    reason: 'RTC frame dropped',
                    retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
                };
            }
            sentSeqs.push(lifecycle.canonicalMessage.ordering?.seq ?? Number.NaN);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    const admittedSeqs: (number | undefined)[] = [];
    for (let index = 1; index <= BACKLOG; index += 1) {
        admittedSeqs.push((await runtime.enqueueIfAbsent(createTrackSend(`m-${index}`))).message.ordering?.seq);
    }
    expect(admittedSeqs).toEqual(Array.from({ length: BACKLOG }, (_, index) => index + 1));
    const heldUntilMs = Date.now() + HELD_MS;
    while (Date.now() < heldUntilMs) {
        await runBatchOrWait(runtime);
    }
    return { carrier, runtime, sentSeqs };
}

/** Charges `SLOW_RUNNER` on the work clock; answers how many rows the work queue's claims have reserved so far. */
function chargeSlowRunner(stores: OutboundTestStores): { readonly count: number; } {
    const store = stores.admissionStore as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const readNames = Object.getOwnPropertyNames(Object.getPrototypeOf(store)).filter((name) => name.startsWith('read'));
    for (const name of readNames) {
        const read = store[name]!.bind(store);
        vi.spyOn(store, name).mockImplementation(async (...args: unknown[]) => {
            vi.setSystemTime(Date.now() + SLOW_RUNNER.readMs);
            return await read(...args);
        });
    }
    const reservedRows = { count: 0 };
    const reserveEntries = stores.workQueue.reserveEntries.bind(stores.workQueue);
    vi.spyOn(stores.workQueue, 'reserveEntries').mockImplementation(async (request) => {
        const reserved = await reserveEntries(request);
        reservedRows.count += reserved.size;
        vi.setSystemTime(Date.now() + SLOW_RUNNER.reservedRowMs * reserved.size);
        return reserved;
    });
    return reservedRows;
}

/** One batch of the runtime's own work task; a batch that ran no attempt waits out the carrier's retry delay. */
async function runBatchOrWait(runtime: object): Promise<void> {
    const before = Date.now();
    await runOutboundWorkTask(runtime);
    if (Date.now() === before) {
        vi.setSystemTime(before + AL_SUBMISSION_NOT_READY_RETRY_MS);
    }
}

function createTrackSend(name: string): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: newALRoute('room.chat', ROOM.groupId, name),
        groupRef: ROOM,
        typeId: 'room.chat.v1',
        resource: { name },
        options: { ttlMs: 60_000, orderingKey: 'chat' }
    });
}
