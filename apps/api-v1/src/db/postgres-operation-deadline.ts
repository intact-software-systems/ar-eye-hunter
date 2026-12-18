import { PostgresDeadlineError } from '@shared-server/postgres/postgres-deadline-error.ts';

import type { PostgresSqlClientSource, PostgresTransactionSqlSource } from './postgres-sql-adapter.ts';

/**
 * One budget from pool admission through COMMIT. Even a single statement needs a transaction
 * so a delayed acquisition cannot leave a write in autocommit after the caller has given up.
 * Only PostgreSQL cancels statements. A second cancel packet could hit the next borrower.
 */
export class PostgresOperationDeadline {
    private readonly timeoutMs: number;
    private readonly expiresAt: number;
    private committing = false;
    private expired = false;

    constructor(timeoutMs: number) {
        this.timeoutMs = timeoutMs;
        this.expiresAt = performance.now() + timeoutMs;
    }

    async run<T>(
        client: PostgresSqlClientSource,
        write: (transaction: PostgresTransactionSqlSource) => Promise<T>
    ): Promise<T> {
        const expiry = Promise.withResolvers<never>();
        const timer = setTimeout(() => {
            this.expired = true;
            expiry.reject(new PostgresDeadlineError(this.committing ? 'unknown' : 'aborted'));
        }, this.timeoutMs);
        try {
            const operation = client.begin(async (transaction) => {
                this.remainingMs();
                const value = await Promise.race([write(transaction), expiry.promise]);
                this.remainingMs();
                this.committing = true;
                return { value };
            });
            return (await Promise.race([operation, expiry.promise])).value;
        }
        catch (error) {
            if (error instanceof Error && 'code' in error) {
                if (error.code === 'QUEUE_TIMEOUT' ||
                    (error.code === '57014' && error.message === 'canceling statement due to statement timeout')) {
                    throw new PostgresDeadlineError('aborted');
                }
            }
            throw error;
        }
        finally {
            clearTimeout(timer);
        }
    }

    async execute<T>(
        transaction: PostgresTransactionSqlSource,
        statement: (connection: PostgresTransactionSqlSource) => PromiseLike<T>
    ): Promise<T> {
        const remaining = this.remainingMs();
        // Leave time for the server's error and rollback. Correctness does not depend on this allowance.
        const allowance = Math.min(250, this.timeoutMs / 10);
        const milliseconds = Math.max(1, Math.floor(remaining - allowance));
        // SELECT set_config would acquire a snapshot before SET TRANSACTION ISOLATION LEVEL.
        // SET cannot bind parameters. Only the clamped integer computed above enters the text.
        // Start the lazy driver query before a planned statement starts its own pipeline.
        const setting = Promise.resolve(transaction.unsafe(
            `set local statement_timeout = ${milliseconds}`, [], { prepare: false }
        ));
        const [, result] = await Promise.all([setting, statement(transaction)]);
        return result;
    }

    private remainingMs(): number {
        const remaining = this.expiresAt - performance.now();
        if (this.expired || remaining <= 0) {
            throw new PostgresDeadlineError('aborted');
        }
        return remaining;
    }
}
