import { PGlite as UntimedPGlite } from '@electric-sql/pglite';

import { BoundedConcurrencyAdmission } from '@shared/resilience/bounded-concurrency-admission.ts';

/** Of the simulated server, which bundles this file in place of the package. */
declare const databaseConnections: number;
declare const passStatementTime: (statements: number) => Promise<void>;

/**
 * PGlite, whose statements take the time that the browser runs measured, as many side by side as the server's pool has
 * connections. PGlite has one connection of its own, so a transaction is done in it at once, and its caller waits for
 * the time of all its statements afterwards, on its connection. Transactions do not wait for each other's rows.
 */
export class PGlite extends UntimedPGlite {
    private readonly connections = new BoundedConcurrencyAdmission({ maxConcurrent: databaseConnections });
    private statements = 0;

    /** Every query and every transaction of PGlite comes through here, one at a time. */
    override async _runExclusiveTransaction<T>(run: () => Promise<T>): Promise<T> {
        return await this.connections.admit(async () => {
            let statements = 0;
            try {
                return await super._runExclusiveTransaction(async () => {
                    this.statements = 0;
                    try {
                        return await run();
                    }
                    finally {
                        statements = this.statements;
                    }
                });
            }
            finally {
                await passStatementTime(statements);
            }
        });
    }

    override async _runExclusiveQuery<T>(run: () => Promise<T>): Promise<T> {
        this.statements += 1;
        return await super._runExclusiveQuery(run);
    }
}
