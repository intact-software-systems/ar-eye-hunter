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
import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    runOutboundWorkTask
} from '../../outbound-runtime-test-fixture.ts';

const DEQUEUE_TYPE = 'WS_OUTBOX';
/** Far past the lease, so only the lease can end the hold. */
const TTL_MS = 6 * AL_OUTBOUND_WORK_LEASE_MS;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('an outbound claim its work loop renews', () => {
    it('holds a dequeued row its authority holds until its first lease end, although the claim was renewed', async () => {
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        const renewedAtMs: number[] = [];
        const renewReservations = outbox.renewReservations.bind(outbox);
        outbox.renewReservations = async (observed) => {
            renewedAtMs.push(Date.now());
            return await renewReservations(observed);
        };
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            stores: createDefaultOutboundTestStores(outbox),
            dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDefaultALOutboundDequeueResilience() },
            readDequeuedAdmissionAuthority: async () => ({
                status: 'not-ready',
                reason: 'RTC room transport is halted',
                retryAfterMs: 50
            }),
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
            route: { topicId: 'chat', resourceId: 'held-renewed', contextId: 'conversation-1' },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: { text: 'held-renewed' },
            options: { ttlMs: TTL_MS }
        });
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant());
        await outbox.enqueueIfAbsent(entry);

        const claimedAtMs = Date.now();
        await runOutboundWorkTask(runtime);
        await vi.advanceTimersByTimeAsync(AL_OUTBOUND_WORK_LEASE_MS - 200);
        const held = await outbox.getItem(entry.key);
        await vi.advanceTimersByTimeAsync(400);
        const released = await outbox.getItem(entry.key);

        expect({
            renewedAfterMs: renewedAtMs.map((atMs) => atMs - claimedAtMs),
            held: held?.status,
            released: released?.status,
            readyAfterMs: released?.dequeueAudit.nextTs === undefined
                ? undefined
                : released.dequeueAudit.nextTs.epochMilliseconds - claimedAtMs
        }).toEqual({
            renewedAfterMs: [AL_OUTBOUND_WORK_LEASE_MS / 2],
            held: EntityStatus.RESERVED,
            released: EntityStatus.RETRY,
            readyAfterMs: AL_OUTBOUND_WORK_LEASE_MS
        });
    });
});
