import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { runInPSqlTransaction } from '@shared-server/postgres/run-in-p-sql-transaction.ts';
import { createWsSessionGenerationLifecycleService } from '@shared-server/rallar-system/websocket/ws-session-generation-lifecycle.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { withPGliteSql } from './pglite-auth-test-harness.ts';

test('PGlite close high-water converges after a stale write, and a later close of its generation leaves it', async () => {
    await withPGliteSql(async (sql) => {
        const lifecycle = createWsSessionGenerationLifecycleService(
            new PSqlRuntimeStateRepository(sql)
        );
        const identity = {
            scope: {
                kind: 'client',
                applicationId: 'ar-eye-hunter',
                workspaceId: 'default',
                principalId: 'owner',
                clientInstanceId: 'owner-instance'
            },
            sessionId: 'owner-session'
        } as const;
        const older = {
            ...identity,
            generationId: 'generation-older',
            generationStartedAtEpochMs: 1_000,
            disconnectedAtEpochMs: 1_001,
            reason: 'socket-closed',
            expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(1_001, 2_000)
        } as const;
        const newer = {
            ...identity,
            generationId: 'generation-newer',
            generationStartedAtEpochMs: 1_100,
            disconnectedAtEpochMs: 1_101,
            reason: 'socket-closed',
            expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(1_101, 2_100)
        } as const;
        const empty = await lifecycle.read(identity);
        const stale = lifecycle.computeClosed(older, empty);
        const winner = lifecycle.computeClosed(newer, empty);

        await runInPSqlTransaction(sql, async (transaction) => await lifecycle.write(transaction, winner));
        await assert.rejects(
            runInPSqlTransaction(sql, async (transaction) => await lifecycle.write(transaction, stale)),
            RuntimeStateWriteConflictError
        );

        const retryRead = await lifecycle.read(identity);
        assert.equal(lifecycle.computeClosed(older, retryRead).outcome, 'none');
        assert.equal(lifecycle.computeClosed(newer, retryRead).outcome, 'none');
        assert.equal(retryRead.state?.generationId, newer.generationId);
        assert.equal(retryRead.persistedExpireAtEpochMs, newer.expireAtEpochMs);

        // "Already closed = no-op": a second close of the closed generation keeps the first close's instant and expiry.
        const later = lifecycle.computeClosed({
            ...newer,
            disconnectedAtEpochMs: newer.disconnectedAtEpochMs + 10_000,
            reason: 'server-lost',
            expireAtEpochMs: newer.expireAtEpochMs + 10_000
        }, retryRead);
        assert.equal(later.outcome, 'none');
        await runInPSqlTransaction(
            sql,
            async (transaction) => await lifecycle.write(transaction, later)
        );
        const laterRead = await lifecycle.read(identity);
        assert.deepEqual(laterRead, retryRead);
    });
});
