import { PSqlFragment } from '@shared-server/postgres/p-sql-fragment.ts';
import type { PSqlExecutorCounters, PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';

import { readDatedWith, type ReadDated } from './dated-database-read.ts';
import type { PostgresStatementCensus } from './postgres-statement-census.ts';

/** postgres.js sends an unprepared statement unnamed, which PostgreSQL plans with its parameters on each execution. */
export interface PostgresUnpreparedStatementOptions {
    readonly prepare: false;
}

/** A postgres.js query: sent when it is awaited, and ended when a signal it was given aborts. */
export interface PostgresPendingQuery<Result> extends PromiseLike<Result> {
    signal(signal: AbortSignal): PostgresPendingQuery<Result>;
}

/**
 * The postgres.js surface this adapter forwards: a template call returns a query, a values call a query fragment,
 * and `unsafe` sends a statement planned per execution as its positional text.
 */
export interface PostgresSqlSource {
    <Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): PostgresPendingQuery<Result>;
    (values: readonly PSqlParameter[]): object;
    unsafe<Result>(
        text: string,
        values: readonly PSqlParameter[],
        options: PostgresUnpreparedStatementOptions
    ): PostgresPendingQuery<Result>;
}

export interface PostgresTransactionSqlSource extends PostgresSqlSource {
    savepoint<T>(write: (transaction: PostgresTransactionSqlSource) => Promise<T>): Promise<T>;
}

/** One connection of the pool, held until `release`: no statement of another caller is sent on it. */
export interface PostgresReservedSqlSource extends PostgresSqlSource {
    release(): void;
}

export interface PostgresSqlClientSource extends PostgresSqlSource {
    reserve(): Promise<PostgresReservedSqlSource>;
    begin<T>(write: (transaction: PostgresTransactionSqlSource) => Promise<T>): Promise<T>;
    notify(channel: string, payload: string): Promise<void | object>;
    listen(
        channel: string,
        onMessage: (payload: string) => void | Promise<void>,
        onSubscribed?: () => void
    ): Promise<void | object>;
    end(): Promise<void>;
}

export interface PostgresSql extends PSqlSql {
    /**
     * A handle on the same pool and counters. Each statement it issues outside a transaction ends when the time has
     * passed, a connection whose server stays silent included: the statement fails, and the pool replaces the connection.
     */
    endingStatementsAfter(timeoutMs: number): PSqlSql;
    /**
     * Reads that each hold a connection of the same pool while they run. The wait for the connection and each statement
     * end when the time has passed, as with `endingStatementsAfter`, and the read fails.
     */
    createDatedReads(timeoutMs: number): ReadDated;
    getExecutorCounters(): PSqlExecutorCounters;
    notify(channel: string, payload: string): Promise<void | object>;
    listen(
        channel: string,
        onMessage: (payload: string) => void | Promise<void>,
        onSubscribed?: () => void
    ): Promise<void | object>;
    end(): Promise<void>;
}

/** Owned by the root handle and shared with every transaction and savepoint handle it opens. */
interface PostgresExecutorCounterState {
    statements: number;
    executorWaitMs: number;
}

/** What every handle of one client records into: its counters, and the census while timing is on. */
interface PostgresStatementRecording {
    readonly counters: PostgresExecutorCounterState;
    readonly census: PostgresStatementCensus | undefined;
}

type PostgresTransactionSql = PSqlSql & {
    savepoint<T>(write: (transaction: PSqlSql) => Promise<T>): Promise<T>;
};

/** A statement planned per execution, as its template call and as its positional text. */
interface PostgresPlannedStatement {
    readonly strings: TemplateStringsArray;
    readonly text: string;
    readonly values: readonly PSqlParameter[];
}

/** How a handle sends a statement planned per execution: unprepared at the root, between plan-cache settings in a transaction. */
type PostgresPlannedStatementStart = <Result>(
    source: PostgresSqlSource,
    statement: PostgresPlannedStatement
) => PromiseLike<Result>;

interface PostgresCountingSql {
    <Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result>;
    (values: readonly PSqlParameter[]): object;
}

/** The census, when given, records every statement of the client and of the transactions it opens. */
export function createPostgresSqlClient(
    client: PostgresSqlClientSource,
    census: PostgresStatementCensus | undefined
): PostgresSql {
    const recording: PostgresStatementRecording = { counters: { statements: 0, executorWaitMs: 0 }, census };
    const root = {
        begin: async <T>(write: (transaction: PSqlSql) => Promise<T>): Promise<T> =>
            await unwrapTransactionResult(
                client.begin(async (transaction) => ({
                    value: await write(createTransactionSql(transaction, recording))
                }))
            ),
        getExecutorCounters: (): PSqlExecutorCounters => ({ ...recording.counters })
    };
    const createRootSql = (source: PostgresSqlSource) =>
        Object.assign(createCountingSql(source, recording, startUnpreparedStatement), root);
    return Object.assign(createRootSql(client), {
        endingStatementsAfter: (timeoutMs: number) => createRootSql(toEndingSource(client, timeoutMs)),
        createDatedReads: (timeoutMs: number): ReadDated => async (read) => {
            const connection = await reserveWithin(client, timeoutMs);
            try {
                const source = toEndingSource(connection, timeoutMs);
                return await readDatedWith(createCountingSql(source, recording, startUnpreparedStatement), read);
            }
            finally {
                connection.release();
            }
        },
        notify: (channel: string, payload: string) => client.notify(channel, payload),
        listen: (channel: string, onMessage: (payload: string) => void | Promise<void>, onSubscribed?: () => void) =>
            client.listen(channel, (payload) => {
                // postgres.js ignores returned promises. A failed delivery must stay local to this notification.
                void deliverPostgresNotification(channel, onMessage, payload);
            }, onSubscribed),
        end: () => client.end()
    });
}

/** A connection that comes after the time has passed goes back to the pool at once. */
async function reserveWithin(client: PostgresSqlClientSource, timeoutMs: number): Promise<PostgresReservedSqlSource> {
    const tooLate = Promise.withResolvers<never>();
    const cancelTimeout = createDefaultBackgroundTimers().schedule(
        () => tooLate.reject(new Error(`No database connection became free within ${timeoutMs} ms.`)),
        timeoutMs
    );
    const reserving = client.reserve();
    try {
        return await Promise.race([reserving, tooLate.promise]);
    }
    catch (error) {
        void reserving.then((connection) => connection.release(), () => undefined);
        throw error;
    }
    finally {
        cancelTimeout();
    }
}

/** The source, each of whose statements is given a signal of its own that aborts once the time has passed. */
function toEndingSource(source: PostgresSqlSource, timeoutMs: number): PostgresSqlSource {
    function sql<Result>(
        strings: TemplateStringsArray,
        ...values: readonly PSqlParameter[]
    ): PostgresPendingQuery<Result>;
    function sql(values: readonly PSqlParameter[]): object;
    function sql<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: readonly PSqlParameter[]
    ): PostgresPendingQuery<Result> | object {
        return isTemplateCall(stringsOrValues)
            ? source<Result>(stringsOrValues, ...values).signal(AbortSignal.timeout(timeoutMs))
            : source(stringsOrValues);
    }
    return Object.assign(sql, {
        unsafe: <Result>(
            text: string,
            values: readonly PSqlParameter[],
            options: PostgresUnpreparedStatementOptions
        ) => source.unsafe<Result>(text, values, options).signal(AbortSignal.timeout(timeoutMs))
    });
}

async function deliverPostgresNotification(
    channel: string,
    onMessage: (payload: string) => void | Promise<void>,
    payload: string
): Promise<void> {
    try {
        await onMessage(payload);
    }
    catch (error) {
        // Database errors may carry complete queries and their bound parameters.
        const code = error instanceof Error && 'code' in error && typeof error.code === 'string'
            ? error.code
            : undefined;
        console.error('PostgreSQL notification handler failed', {
            channel,
            name: error instanceof Error ? error.name : 'Error',
            code
        });
    }
}

function createTransactionSql(
    transaction: PostgresTransactionSqlSource,
    recording: PostgresStatementRecording
): PostgresTransactionSql {
    const sql = createCountingSql(transaction, recording, startCustomPlannedStatement);
    const savepoint = async <T>(write: (nested: PSqlSql) => Promise<T>): Promise<T> =>
        await unwrapTransactionResult(
            transaction.savepoint(async (nested) => ({ value: await write(createTransactionSql(nested, recording)) }))
        );
    return Object.assign(sql, {
        begin: savepoint,
        savepoint,
        getExecutorCounters: (): PSqlExecutorCounters => ({ ...recording.counters })
    });
}

/**
 * postgres.js resolves an array returned from a transaction callback element by element, so the
 * written value travels inside an object and is unwrapped here.
 */
async function unwrapTransactionResult<T>(result: Promise<Readonly<{ value: T; }>>): Promise<T> {
    return (await result).value;
}

function createCountingSql(
    source: PostgresSqlSource,
    recording: PostgresStatementRecording,
    startPlannedStatement: PostgresPlannedStatementStart
): PostgresCountingSql {
    const { counters, census } = recording;
    function sql<Result>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]): Promise<Result>;
    function sql(values: readonly PSqlParameter[]): object;
    function sql<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: readonly PSqlParameter[]
    ): Promise<Result> | object {
        if (!isTemplateCall(stringsOrValues)) {
            return source(stringsOrValues);
        }
        counters.statements += 1;
        const calledAt = performance.now();
        const text = PSqlFragment.getPlannedPerExecutionText(stringsOrValues);
        const pending = text === undefined
            ? source<Result>(stringsOrValues, ...values)
            : startPlannedStatement<Result>(source, { strings: stringsOrValues, text, values });
        return Promise.resolve(pending).finally(() => {
            const executorWaitMs = performance.now() - calledAt;
            counters.executorWaitMs += executorWaitMs;
            census?.record({ strings: stringsOrValues, values, executorWaitMs });
        });
    }
    return sql;
}

/**
 * postgres.js sends an unprepared statement with parameters as two round trips, a describe and then the execution; in
 * auto-commit there is no transaction a plan-cache setting could be scoped to.
 */
function startUnpreparedStatement<Result>(
    source: PostgresSqlSource,
    { text, values }: PostgresPlannedStatement
): PromiseLike<Result> {
    PSqlFragment.assertPositionalParameters(values);
    return source.unsafe<Result>(text, values, { prepare: false });
}

/**
 * The prepared statement between two transaction-scoped plan-cache settings, issued together so postgres.js pipelines
 * them in one write: one round trip, and a plan built with this execution's parameters. The settings are not counted.
 */
async function startCustomPlannedStatement<Result>(
    source: PostgresSqlSource,
    { strings, values }: PostgresPlannedStatement
): Promise<Result> {
    const [, result] = await Promise.all([
        source`set local plan_cache_mode = force_custom_plan`,
        source<Result>(strings, ...values),
        source`set local plan_cache_mode = default`
    ]);
    return result;
}

function isTemplateCall(value: TemplateStringsArray | readonly PSqlParameter[]): value is TemplateStringsArray {
    return Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, 'raw');
}
