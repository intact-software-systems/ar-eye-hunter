import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { runInPSqlTransaction } from '@shared-server/postgres/run-in-p-sql-transaction.ts';
import { writeWsConnectionCloseGuard } from '@shared-server/rallar-system/client-state/connection-close-guard/write-ws-connection-close-guard.ts';
import { createWsConnectionCloseGuardReader } from '@shared-server/rallar-system/client-state/connection-close-guard/ws-connection-close-guard-reader.ts';
import {
    computeWsConnectionGuardClosed,
    type WsConnectionCloseGuardRow
} from '@shared-server/rallar-system/client-state/connection-close-guard/ws-connection-close-guard.ts';
import { computeRuntimeStateConditionalWrite } from '@shared-server/runtime-state/compute-runtime-state-conditional-write.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { withPGliteSql } from './pglite-auth-test-harness.ts';

test('PGlite connection close guard converges after a stale write, and a later close of its connection leaves it', async () => {
    await withPGliteSql(async (sql) => {
        const guards = createWsConnectionCloseGuardReader(new PSqlRuntimeStateRepository(sql));
        const session = {
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default',
            principalId: 'owner',
            clientInstanceId: 'owner-instance',
            sessionId: 'owner-session'
        };
        const nowEpochMs = Date.now();
        // The older connection's process had the clock ahead: only its number says that it is the older one.
        const older = {
            session,
            generationId: 'generation-older',
            generationVersion: 11,
            disconnectedAtEpochMs: nowEpochMs + 5_000,
            reason: 'socket-closed',
            expireAtEpochMs: nowEpochMs + 60_000
        };
        const newer = {
            session,
            generationId: 'generation-newer',
            generationVersion: 12,
            disconnectedAtEpochMs: nowEpochMs,
            reason: 'socket-closed',
            expireAtEpochMs: nowEpochMs + 60_000
        };
        assert.equal(await guards.readCloseGuard(session), null);
        const stale = computeWsConnectionGuardClosed(older, null);

        await writeGuard(sql, computeWsConnectionGuardClosed(newer, null));
        await assert.rejects(writeGuard(sql, stale), RuntimeStateWriteConflictError);

        const retryRead = await guards.readCloseGuard(session);
        assert.deepEqual(retryRead?.guard, { version: 1, status: 'closed', ...newer });
        assert.equal(computeWsConnectionGuardClosed(older, retryRead), null);

        // "Already closed = no-op": a second close of the closed connection keeps the first close's instant and expiry.
        assert.equal(
            computeWsConnectionGuardClosed({
                ...newer,
                disconnectedAtEpochMs: newer.disconnectedAtEpochMs + 10_000,
                reason: 'server-lost',
                expireAtEpochMs: newer.expireAtEpochMs + 10_000
            }, retryRead),
            null
        );
    });
});

async function writeGuard(sql: PGliteSql, row: WsConnectionCloseGuardRow | null): Promise<void> {
    assert.ok(row !== null);
    await runInPSqlTransaction(sql, async (transaction) => await writeWsConnectionCloseGuard(transaction, computeRuntimeStateConditionalWrite(row)));
}
