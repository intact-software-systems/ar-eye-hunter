import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { createDefaultApplicationPool } from './create-default-application-pool.ts';
import type { SuspendedTransactionReport } from './suspended-transaction-process.ts';

/**
 * A server suspended inside a transaction (SIGSTOP, a paused virtual machine) keeps its connection and its row locks.
 * The other server's one statement is refused after 20 s, so it succeeds only if PostgreSQL ends the transaction first.
 */
test.skipIf(process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1')(
    'a process suspended inside a transaction neither blocks the row for others nor writes late when it runs again',
    async () => {
        const other = await createDefaultApplicationPool(1);
        const sql = other.database;
        await sql`drop table if exists suspended_transaction_probe`;
        await sql`create table suspended_transaction_probe (writers text not null)`;
        await sql`insert into suspended_transaction_probe values ('created')`;
        const suspended = Bun.spawn({
            cmd: ['bun', fileURLToPath(new URL('./suspended-transaction-process.ts', import.meta.url))],
            stdin: 'pipe',
            stdout: 'pipe',
            stderr: 'inherit'
        });
        try {
            const lines = suspended.stdout.pipeThrough(new TextDecoderStream()).getReader();
            assert.equal((await lines.read()).value, 'holding\n');
            suspended.kill('SIGSTOP');

            await sql`update suspended_transaction_probe set writers = writers || ' other'`;

            suspended.kill('SIGCONT');
            suspended.stdin.write('resumed\n');
            await suspended.stdin.end();
            const report: SuspendedTransactionReport = JSON.parse((await lines.read()).value ?? '');
            assert.deepEqual(report, { transactionFailure: '25P03', lateStatementFailure: 'CONNECTION_CLOSED' });
            assert.equal(await suspended.exited, 0);
            const [row] = await sql<{ writers: string; }[]>`select writers from suspended_transaction_probe`;
            assert.equal(row.writers, 'created other retry');
        }
        finally {
            suspended.kill('SIGKILL');
            await suspended.exited;
            await sql`drop table if exists suspended_transaction_probe`;
            await other.close();
        }
    },
    60_000
);
