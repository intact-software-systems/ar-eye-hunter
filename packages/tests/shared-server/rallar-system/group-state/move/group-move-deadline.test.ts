import { Temporal } from '@js-temporal/polyfill';
import { computeAppOutboxSignal } from '@shared-server/rallar-system/app-outbox/compute-app-outbox-signal.ts';
import {
    decodeGroupMoveDeadline,
    groupMoveDeadlineDueAt,
    toGroupMoveDeadlineRoute,
    type GroupMoveDeadline,
    type GroupMoveDepartureDeadline
} from '@shared-server/rallar-system/group-state/move/group-move-deadline.ts';
import { installGroupMoveDeadline } from '@shared-server/rallar-system/group-state/move/group-move-inbox.ts';
import {
    computeGroupMoveDepartureSignal,
    computeGroupMovePublication
} from '@shared-server/rallar-system/group-state/move/group-move-outbox.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { GROUP_MOVE_PROPOSAL_TTL_MS, type GroupMove } from '@shared/api/mutation/group-move.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { describe, expect, it } from 'vitest';
import { createResilience } from '../inbox/group-state-inbox-test-runtime.ts';

it('retries durable deadline delivery after a reader restart without treating retry time as command identity', async () => {
    let now = Date.now();
    const source = { applicationId: 'app', workspaceId: 'default', groupId: 'source' };
    const move: GroupMove = {
        source,
        destination: { ...source, groupId: 'destination' },
        moveId: 'deadline-move',
        organizerSessionId: 'alice-session',
        participants: [{
            principalId: 'alice',
            sessionId: 'alice-session',
            generationId: 'generation',
            generationVersion: now - 130000,
            confirmedAtEpochMs: null,
            arrivedAtEpochMs: null
        }],
        createdAtEpochMs: now - 120100,
        expiresAtEpochMs: now - 100,
        completedAtEpochMs: null,
        status: 'proposed',
        reason: null,
        admissionFailure: null
    };
    const publication = computeGroupMovePublication({
        move,
        revision: 0,
        createdAtEpochMs: move.createdAtEpochMs,
        retentionMs: 86400000,
        serviceId: 'server',
        traceId: 'deadline-test',
        previousStatus: null
    });
    const entry = publication.outbox.find((write) => JSON.parse(write.entry.resource).payload.typeId === 'GROUP_MOVE_DEADLINE')?.entry;
    if (!entry) {
        throw new Error('Expected durable deadline work');
    }
    const queue = new InMemoryQueueBox(new Map(), () => Temporal.Instant.fromEpochMilliseconds(now));
    await queue.enqueueIfAbsent(entry);
    const beforeRestart = new OutboxQueueReader(queue);
    installGroupMoveDeadline({
        outboxQueueReader: beforeRestart,
        now: () => now,
        enqueue: async () => {
            throw new Error('Database temporarily unavailable');
        }
    });
    await beforeRestart.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createResilience());
    const retry = await queue.getItem(entry.key);
    expect(retry?.status).not.toBe(EntityStatus.COMPLETED);
    expect(retry?.dequeueAudit.attempts).toBe(1);
    expect(retry?.dequeueAudit.nextTs?.epochMilliseconds).toBeGreaterThan(move.expiresAtEpochMs);

    now += 1000;
    const delivered: GroupMoveDeadline[] = [];
    const afterRestart = new OutboxQueueReader(queue);
    installGroupMoveDeadline({
        outboxQueueReader: afterRestart,
        now: () => now,
        enqueue: async (command) => {
            delivered.push(command);
            return entry;
        }
    });
    await afterRestart.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createResilience());
    expect(delivered).toEqual([{ source, moveId: move.moveId, expiresAtEpochMs: move.expiresAtEpochMs }]);
    expect((await queue.getItem(entry.key))?.status).toBe(EntityStatus.COMPLETED);
});

const DEPARTURE_SOURCE = { applicationId: 'app', workspaceId: 'default', groupId: 'source' };
const DEPARTURE: GroupMoveDepartureDeadline = {
    kind: 'participant-departure',
    source: DEPARTURE_SOURCE,
    moveId: 'departure-move',
    sessionId: 'bob-session',
    generationId: 'bob-generation',
    generationVersion: 1_000,
    departedAtEpochMs: 5_000
};

describe('participant departure signal', () => {
    it('decodes only its exact shape and is due at the departure', () => {
        expect(decodeGroupMoveDeadline(JSON.parse(JSON.stringify(DEPARTURE)))).toEqual(DEPARTURE);
        expect(groupMoveDeadlineDueAt(DEPARTURE)).toBe(5_000);
        expect(() => decodeGroupMoveDeadline({ ...DEPARTURE, principalId: 'bob' })).toThrow(TypeError);
        const { generationId: _generationId, ...withoutGeneration } = DEPARTURE;
        expect(() => decodeGroupMoveDeadline(withoutGeneration)).toThrow(TypeError);
        expect(() => decodeGroupMoveDeadline({ ...DEPARTURE, departedAtEpochMs: 0 })).toThrow(TypeError);
        expect(() => decodeGroupMoveDeadline({ ...DEPARTURE, generationVersion: -1 })).toThrow(TypeError);
        expect(() => decodeGroupMoveDeadline({ ...DEPARTURE, kind: 'organizer-departure' })).toThrow(TypeError);
    });

    it('routes each ended generation to its own work item', () => {
        expect(toGroupMoveDeadlineRoute(DEPARTURE)).toEqual(toGroupMoveDeadlineRoute({ ...DEPARTURE }));
        expect(toGroupMoveDeadlineRoute(DEPARTURE)).not.toEqual(toGroupMoveDeadlineRoute({ ...DEPARTURE, generationVersion: 2_000 }));
        expect(toGroupMoveDeadlineRoute(DEPARTURE).contextId)
            .toBe(toGroupMoveDeadlineRoute({ source: DEPARTURE_SOURCE, moveId: 'departure-move', expiresAtEpochMs: 9_000 }).contextId);
    });

    it('is delivered at once from the instant its presence command committed it', async () => {
        const signal = computeGroupMoveDepartureSignal({ ...withoutKind(DEPARTURE), serviceId: 'server', traceId: 'departure-trace' });
        if (signal === null) {
            throw new Error('A pinnable departure builds a signal');
        }
        const message = decodePersistedALMessageRow(signal.entry);
        expect(message.payload.typeId).toBe('GROUP_MOVE_DEADLINE');
        expect(decodeGroupMoveDeadline(JSON.parse(message.payload.resource))).toEqual(DEPARTURE);
        expect(message.id.ts).toBe(DEPARTURE.departedAtEpochMs);
        expect(signal.entry.dequeueAudit.nextTs?.epochMilliseconds).toBe(DEPARTURE.departedAtEpochMs);
        expect(message.constraints?.expiresAtMs).toBe(DEPARTURE.departedAtEpochMs + GROUP_MOVE_PROPOSAL_TTL_MS);
        expect(await deliverOnce(signal.entry, DEPARTURE.departedAtEpochMs)).toEqual({ delivered: [DEPARTURE], status: EntityStatus.COMPLETED });
    });

    it('builds no signal for a presence identity no proposal could have pinned', () => {
        const tooLong = 'x'.repeat(257);
        const departure = { ...withoutKind(DEPARTURE), serviceId: 'server', traceId: 'departure-trace' };
        expect(computeGroupMoveDepartureSignal({ ...departure, sessionId: tooLong })).toBeNull();
        expect(computeGroupMoveDepartureSignal({ ...departure, generationId: tooLong })).toBeNull();
        expect(computeGroupMoveDepartureSignal({ ...departure, generationId: 'x'.repeat(256) })).not.toBeNull();
    });

    it('refuses a departure signal that claims to be due after its own commit', async () => {
        const signal = computeAppOutboxSignal({
            ...toGroupMoveDeadlineRoute(DEPARTURE),
            typeId: 'GROUP_MOVE_DEADLINE',
            resource: JSON.stringify(DEPARTURE),
            createdAtEpochMs: DEPARTURE.departedAtEpochMs - 1,
            dueAtEpochMs: DEPARTURE.departedAtEpochMs,
            expiresAtEpochMs: DEPARTURE.departedAtEpochMs + GROUP_MOVE_PROPOSAL_TTL_MS,
            serviceId: 'server',
            traceId: 'forged-departure'
        });
        const outcome = await deliverOnce(signal.entry, DEPARTURE.departedAtEpochMs);
        expect(outcome.delivered).toEqual([]);
        expect(outcome.status).not.toBe(EntityStatus.COMPLETED);
    });

    it('still refuses a proposal deadline that is due at its own commit', async () => {
        const proposal = { source: DEPARTURE_SOURCE, moveId: 'departure-move', expiresAtEpochMs: 5_000 };
        const signal = computeAppOutboxSignal({
            ...toGroupMoveDeadlineRoute(proposal),
            typeId: 'GROUP_MOVE_DEADLINE',
            resource: JSON.stringify(proposal),
            createdAtEpochMs: 5_000,
            dueAtEpochMs: 5_000,
            expiresAtEpochMs: 5_000 + GROUP_MOVE_PROPOSAL_TTL_MS,
            serviceId: 'server',
            traceId: 'early-proposal'
        });
        expect((await deliverOnce(signal.entry, 5_000)).delivered).toEqual([]);
    });
});

function withoutKind({ kind: _kind, ...departure }: GroupMoveDepartureDeadline): Omit<GroupMoveDepartureDeadline, 'kind'> {
    return departure;
}

async function deliverOnce(entry: ResourceEntry, now: number): Promise<{ delivered: GroupMoveDeadline[]; status: EntityStatus | undefined; }> {
    const queue = new InMemoryQueueBox(new Map(), () => Temporal.Instant.fromEpochMilliseconds(now));
    await queue.enqueueIfAbsent(entry);
    const delivered: GroupMoveDeadline[] = [];
    const reader = new OutboxQueueReader(queue);
    installGroupMoveDeadline({
        outboxQueueReader: reader,
        now: () => now,
        enqueue: async (command) => {
            delivered.push(command);
            return entry;
        }
    });
    await reader.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createResilience());
    return { delivered, status: (await queue.getItem(entry.key))?.status };
}
