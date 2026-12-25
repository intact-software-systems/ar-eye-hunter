import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

export interface RunCommandOnFreshDatabaseInput {
    /** `DATABASE_URL`: a PostgreSQL server whose user may create databases. The database it names is only connected to. */
    readonly serverUrl: string | undefined;
    readonly dependencies: FreshDatabaseRunDependencies;
}

export interface FreshDatabaseRunDependencies {
    /** Creates a database under a name no other has, passes its URL on, and drops it once the run has ended or failed. */
    readonly withFreshDatabase: <T>(serverUrl: string, run: (databaseUrl: string) => Promise<T>) => Promise<T>;
    /** Both answer the exit code of the process they start on the database. */
    readonly migrate: (databaseUrl: string) => Promise<number>;
    readonly runCommand: (databaseUrl: string) => Promise<number>;
}

/** The migrations of an empty database take seconds; a server that hangs in them is given up on after this. */
export const FRESH_DATABASE_MIGRATIONS_TIMEOUT_MS = 120_000;

/**
 * Runs the command on a migrated database of its own, and answers its exit code. The left says why there was no such
 * database, in which case the command was not started, or why the database was not dropped after it.
 */
export async function runCommandOnFreshDatabase(
    { serverUrl, dependencies }: RunCommandOnFreshDatabaseInput
): Promise<Either<string, number>> {
    if (serverUrl === undefined || serverUrl.trim() === '') {
        return Either.ofLeft(
            'DATABASE_URL is not set; it must name a PostgreSQL server whose user may create databases'
        );
    }
    try {
        return await dependencies.withFreshDatabase(serverUrl, async (databaseUrl) => {
            const migrated = await dependencies.migrate(databaseUrl);
            return migrated === 0
                ? Either.ofRight<string, number>(await dependencies.runCommand(databaseUrl))
                : Either.ofLeft<string, number>(
                    `the migrations of the run's fresh database ended with exit code ${migrated}`
                );
        });
    }
    catch (error) {
        const reason = toReason(toError(error));
        return Either.ofLeft(
            `a fresh database could not be created or dropped on the server of DATABASE_URL: ${reason}`
        );
    }
}

/** A refused connection to a name with two addresses has an empty message and one error for each. */
function toReason(error: Error): string {
    return error instanceof AggregateError
        ? error.errors.map((cause) => toError(cause).message).join('; ')
        : error.message;
}
