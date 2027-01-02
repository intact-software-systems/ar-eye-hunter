import { describe, expect, it } from 'vitest';

import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { createPostgresTestRequestIdFactory } from './test-support/create-postgres-test-request-id-factory.ts';
import {
    readAppInboxRowState,
    readGroupFormationReceipt,
    requireFormationValue,
    toJoinCommand
} from './test-support/postgres-group-formation-fixture.ts';
import {
    enqueueCommandsInOrder,
    readJoinEvents,
    readResults,
    readResultTransactionIds,
    toJoinAnswer,
    waitForClaimed,
    withJoinBatchCluster
} from './test-support/postgres-group-join-batch-harness.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const requestIdFor = createPostgresTestRequestIdFactory();

describe('joins of one room that wait together', () => {
    postgresIt('enter in order by one transaction for up to sixteen, each with its own event, version, notices and answer', async () => {
        await withJoinBatchCluster({
            serverCount: 1,
            roomCount: 1,
            maxMembers: null,
            requestIdFor,
            run: async ({ setupSql, rooms: [room], servers: [server] }) => {
                const before = requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room').group;
                const principalIds = Array.from({ length: 20 }, (_, index) => `player-${index + 10}`);
                const queued = await enqueueCommandsInOrder(
                    setupSql,
                    principalIds.map((principalId) =>
                        toJoinCommand({ runtime: server.runtime, fixture: room, principalId, requestId: requestIdFor(`batch-${principalId}`) })
                    )
                );
                const keys = queued.map(({ command }) => command.queueKey);
                server.runtime.armBarrier();
                const served = server.runtime.dequeueUntilSettled(readResults(queued));
                await server.hold.arrived;
                await waitForClaimed(setupSql, keys, 16);
                server.hold.release();
                const answers = await served;

                // The sixteen held rows enter by the held transaction and the one after it, so one of them lets in eight.
                const batches = Object.values(Object.groupBy(await readResultTransactionIds(setupSql, keys), (id) => id))
                    .map((ids) => ids?.length ?? 0);
                expect(Math.max(...batches)).toBeGreaterThanOrEqual(8);
                expect(Math.max(...batches)).toBeLessThanOrEqual(16);

                const versions = principalIds.map((_, index) => before.snapshotVersion + 1 + index);
                expect(
                    (await readJoinEvents(room, before.snapshotVersion)).map(({ requestId, snapshotVersion, payload }) => ({
                        requestId,
                        snapshotVersion,
                        payload
                    }))
                )
                    .toEqual(queued.map(({ command }, index) => ({
                        requestId: command.enqueue.resourceId,
                        snapshotVersion: versions[index],
                        payload: { principalId: principalIds[index] }
                    })));
                const receipts = await Promise.all(queued.map(({ command }) => readGroupFormationReceipt(room, command)));
                expect(receipts.map(({ outcome, attemptCount, snapshotVersion }) => ({ outcome, attemptCount, snapshotVersion })))
                    .toEqual(versions.map((snapshotVersion) => ({ outcome: 'applied', attemptCount: 1, snapshotVersion })));
                expect(new Set(receipts.flatMap((receipt) => receipt.outboxIds)).size).toBe(receipts.flatMap((receipt) => receipt.outboxIds).length);
                expect(receipts.every((receipt) => receipt.outboxIds.length === receipts[0].outboxIds.length)).toBe(true);
                expect(answers.map(toJoinAnswer)).toEqual(principalIds.map((principalId, index) => ({
                    eventOf: principalId,
                    snapshotVersion: versions[index],
                    activeMemberCount: before.activeMemberCount + 1 + index
                })));

                expect(await Promise.all(queued.map(({ command }) => readAppInboxRowState(setupSql, command.queueKey))))
                    .toEqual(queued.map(() => ({ status: EntityStatus.COMPLETED, attempts: 1, hasResult: true })));
                const after = requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room');
                expect(after.group.activeMemberCount).toBe(before.activeMemberCount + 20);
                expect(after.members.filter((member) => member.status === 'active').map((member) => member.principalId).sort())
                    .toEqual(['alice', 'bob', ...principalIds].sort());
            }
        });
    }, 90_000);
});
