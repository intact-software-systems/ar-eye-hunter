import { describe, expect, it } from 'vitest';

import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createGroupStateTransactionBoundaryHarness,
    createReconfigureGroupStateTransactionBoundaryHarness,
    type GroupTransactionFailurePhase
} from './group-state-transaction-boundary-fixture.ts';

const FAILURE_PHASES = [
    'domain-write',
    'resource-result-replace',
    'reservation-finish',
    'transaction-commit-return'
] as const satisfies readonly GroupTransactionFailurePhase[];

describe('group-state AppInbox transaction failure boundaries', () => {
    it.each(FAILURE_PHASES)(
        'rolls back and exposes no private result, observation, or wake at %s',
        async (failurePhase) => {
            const harness = await createGroupStateTransactionBoundaryHarness(failurePhase);

            await expect(harness.handler.writeQueuedGroupStateMutation(harness.context)).rejects.toThrow(
                `controlled ${failurePhase} failure`
            );

            expect(harness.reachedStages).toContain(failurePhase);
            expect(await harness.repository.readSnapshot(harness.groupRef)).toBeUndefined();
            expect(await harness.repository.listEvents(harness.groupRef)).toEqual([]);
            expect(await harness.results.findByKey(harness.context.entry.key)).toBeUndefined();
            expect(await harness.queue.getItem(harness.context.entry.key)).toMatchObject({
                status: EntityStatus.RESERVED,
                dequeueAudit: { attempts: 1 }
            });
            expect(harness.outboxEntries.size).toBe(0);
            expect(harness.transactionWriter.read(harness.context)).toEqual({ state: 'pending' });
            expect(harness.observedSnapshots).toEqual([]);
            expect(harness.readWakeCount()).toBe(0);
            expect(harness.formationMutationEvents).toEqual([]);
        }
    );

    it('rolls back hold reconfigure group, event, and presence-summary work when commit fails', async () => {
        const harness = await createReconfigureGroupStateTransactionBoundaryHarness(
            'transaction-commit-return'
        );

        const before = [...harness.outboxEntries.entries()];
        await expect(harness.handler.writeQueuedGroupStateMutation(harness.context)).rejects.toThrow(
            'controlled transaction-commit-return failure'
        );

        expect(harness.reachedStages).toContain('transaction-commit-return');
        expect((await harness.repository.readSnapshot(harness.groupRef))?.group.lifecycleState).toBe('active');
        expect(await harness.repository.listEvents(harness.groupRef)).toHaveLength(1);
        expect([...harness.outboxEntries.entries()]).toEqual(before);
        expect(await harness.results.findByKey(harness.context.entry.key)).toBeUndefined();
        expect(harness.transactionWriter.read(harness.context)).toEqual({ state: 'pending' });
        expect(harness.readWakeCount()).toBe(1);
        expect(harness.formationMutationEvents).toHaveLength(1);
    });
});
