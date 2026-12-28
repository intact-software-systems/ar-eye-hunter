import type { PSqlParameter, PSqlQuery } from '@shared-server/postgres/p-sql-sql.ts';

export interface DatedDatabaseRead<Value> {
    readonly value: Value;
    /**
     * When the last statement of the read was sent, by `performance.now()`: its answer shows every change committed
     * before. For a read whose answer is the one its last statement gave.
     */
    readonly sentAtMs: number;
}

/**
 * Runs a read and dates what it answered. The read has a connection to itself, so its statements wait behind no other,
 * in the process or on the connection, and the time after `sentAtMs` is the time the database and the way to it took.
 */
export type ReadDated = <Value>(read: (query: PSqlQuery) => Promise<Value>) => Promise<DatedDatabaseRead<Value>>;

/** Dates a read that is made with the query. A statement that waits in it counts from when it was handed over. */
export async function readDatedWith<Value>(
    query: PSqlQuery,
    read: (query: PSqlQuery) => Promise<Value>
): Promise<DatedDatabaseRead<Value>> {
    let sentAtMs = performance.now();
    const value = await read(
        async <Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result> => {
            sentAtMs = performance.now();
            return await query<Result>(strings, ...values);
        }
    );
    return { value, sentAtMs };
}
