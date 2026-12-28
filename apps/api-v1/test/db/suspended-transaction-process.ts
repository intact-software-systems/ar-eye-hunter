import { createDefaultApplicationPool } from './create-default-application-pool.ts';

/** What the suspended process saw once it ran again. */
export interface SuspendedTransactionReport {
    readonly transactionFailure: string;
    readonly lateStatementFailure: string;
}

/**
 * Locks the probe row in an open transaction, says so, and goes on when its parent writes a line. The pool has one
 * connection, so the fresh attempt reopens the one the lost transaction still refers to.
 */
async function runSuspendedTransaction(): Promise<SuspendedTransactionReport> {
    const lifecycle = await createDefaultApplicationPool(1);
    const sql = lifecycle.database;
    const resumed = Promise.withResolvers<void>();
    const retried = Promise.withResolvers<void>();
    const lateStatement = Promise.withResolvers<string>();
    process.stdin.once('data', () => resumed.resolve());
    try {
        const transactionFailure = await sql.begin(async (transaction) => {
            await transaction`update suspended_transaction_probe set writers = writers || ' suspended'`;
            console.log('holding');
            await retried.promise;
            await transaction`update suspended_transaction_probe set writers = writers || ' late'`
                .then(() => lateStatement.resolve('accepted'), (error) => lateStatement.resolve(toFailureCode(error)));
        }).then(() => 'committed', toFailureCode);
        await resumed.promise;
        await sql.begin(async (transaction) => {
            await transaction`update suspended_transaction_probe set writers = writers || ' retry'`;
        });
        retried.resolve();
        return { transactionFailure, lateStatementFailure: await lateStatement.promise };
    }
    finally {
        await lifecycle.close();
    }
}

function toFailureCode(error: Error & { readonly code?: string; }): string {
    return error.code ?? error.name;
}

if (import.meta.main) {
    console.log(JSON.stringify(await runSuspendedTransaction()));
    process.exit(0);
}
