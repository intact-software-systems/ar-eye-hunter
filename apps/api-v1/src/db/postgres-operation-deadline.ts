import { PostgresDeadlineError } from '@shared-server/postgres/postgres-deadline-error.ts';

import type { PostgresSqlClientSource, PostgresSqlSource, PostgresTransactionSqlSource } from './postgres-sql-adapter.ts';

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

    /** The driver's batch has a single Sync, so both statements share one implicit transaction.
     * Keep the connection reserved until settlement even when the caller has already timed out. */
    runStatement<T>(
        client: PostgresSqlClientSource,
        execute: (connection: PostgresSqlSource) => PromiseLike<T>
    ): Promise<T> {
        return this.withDeadline(async () => {
            const connection = await client.reserve();
            try {
                const milliseconds = this.statementTimeoutMs();
                const setting = connection`select set_config('statement_timeout', ${String(milliseconds)}, true)`;
                const pending = execute(connection);
                this.remainingMs();
                // Once sent, the statement can commit before the reply reaches us.
                this.committing = true;
                const [, result] = await connection.batch([setting, pending]);
                return result;
            }
            finally {
                connection.release();
            }
        });
    }

    run<T>(
        client: PostgresSqlClientSource,
        write: (transaction: PostgresTransactionSqlSource) => Promise<T>
    ): Promise<T> {
        return this.withDeadline(async (expiry) => {
            const result = await client.begin(async (transaction) => {
                this.remainingMs();
                const value = await Promise.race([write(transaction), expiry]);
                this.remainingMs();
                this.committing = true;
                return { value };
            });
            return result.value;
        });
    }

    private async withDeadline<T>(start: (expiry: Promise<never>) => Promise<T>): Promise<T> {
        const expiry = Promise.withResolvers<never>();
        const timer = setTimeout(() => {
            this.expired = true;
            expiry.reject(new PostgresDeadlineError(this.committing ? 'unknown' : 'aborted'));
        }, this.timeoutMs);
        try {
            return await Promise.race([start(expiry.promise), expiry.promise]);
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
        const milliseconds = this.statementTimeoutMs();
        // SELECT set_config would acquire a snapshot before SET TRANSACTION ISOLATION LEVEL.
        // SET cannot bind parameters. Only the clamped integer computed above enters the text.
        // Start the lazy driver query before a planned statement starts its own pipeline.
        const setting = Promise.resolve(transaction.unsafe(
            `set local statement_timeout = ${milliseconds}`, [], { prepare: false }
        ));
        const [, result] = await Promise.all([setting, statement(transaction)]);
        return result;
    }

    private statementTimeoutMs(): number {
        // Leave time for the server's error and rollback. Correctness does not depend on this allowance.
        const allowance = Math.min(250, this.timeoutMs / 10);
        return Math.max(1, Math.floor(this.remainingMs() - allowance));
    }

    private remainingMs(): number {
        const remaining = this.expiresAt - performance.now();
        if (this.expired || remaining <= 0) {
            throw new PostgresDeadlineError('aborted');
        }
        return remaining;
    }
}
