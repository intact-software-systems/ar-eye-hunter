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
    runOutboundWorkTask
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

// Red on purpose: evidence for a pending ruling on the sender's held-backlog order (buffered-track-drains, PR #1195).
it('sends a held ordered backlog lowest sequence first once its carrier is ready again', async () => {
    vi.useFakeTimers();
    const carrier = { ready: false };
    const sentSeqs: number[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores: createDefaultOutboundTestStores(),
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
    const heldUntilMs = Date.now() + HELD_MS;
    while (Date.now() < heldUntilMs) {
        await runBatchOrWait(runtime);
    }

    carrier.ready = true;
    for (let batch = 0; batch < BACKLOG && sentSeqs.length < BACKLOG; batch += 1) {
        await runBatchOrWait(runtime);
    }

    const seqs = Array.from({ length: BACKLOG }, (_, index) => index + 1);
    expect(admittedSeqs).toEqual(seqs);
    expect(sentSeqs).toEqual(seqs);
});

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
