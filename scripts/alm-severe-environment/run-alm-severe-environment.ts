import { spawn } from 'node:child_process';

import { withManagedPostgresRunDatabase } from '@shared-test/black-box-runner/managed-api/api-v1-managed-postgres-run-database.mts';

import { FRESH_DATABASE_MIGRATIONS_TIMEOUT_MS, runCommandOnFreshDatabase } from './run-command-on-fresh-database.ts';

/**
 * Runs the command it is given, the profile's own `playwright test`, with `DATABASE_URL` naming a fresh and migrated
 * database. It is made before Playwright starts the API and dropped after Playwright has stopped it, so none of its time
 * is in a run's phases, and Playwright's own time limit does not count it either.
 */

/** The databases of killed runs, which nothing drops, are found by it. */
const DATABASE_RUN_NAME = 'alm-severe';
const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

const [program, ...args] = process.argv.slice(2);
if (program === undefined) {
    throw new Error('Usage: run-alm-severe-environment.ts <command> [arguments]');
}

const ended = await runCommandOnFreshDatabase({
    serverUrl: process.env.DATABASE_URL,
    dependencies: {
        withFreshDatabase: async (serverUrl, run) =>
            await withManagedPostgresRunDatabase(serverUrl, DATABASE_RUN_NAME, run),
        migrate: async (databaseUrl) =>
            await runProgram(['npm', 'run', 'db:migrate'], databaseUrl, FRESH_DATABASE_MIGRATIONS_TIMEOUT_MS),
        runCommand: async (databaseUrl) => await runProgram([program, ...args], databaseUrl)
    }
});
if (ended.left !== undefined) {
    console.error(`The severe-environment run failed: ${ended.left}.`);
}
process.exitCode = ended.right ?? 1;

/**
 * A run that is stopped interrupts the program and waits for its end, so that the database is dropped after it. The
 * interrupt stands for a termination too, at which Playwright would leave its servers behind.
 */
async function runProgram(
    [command, ...commandArguments]: readonly string[],
    databaseUrl: string,
    timeout?: number
): Promise<number> {
    const child = spawn(command, commandArguments, {
        env: { ...process.env, DATABASE_URL: databaseUrl },
        stdio: 'inherit',
        timeout
    });
    const interruptProgram = () => child.kill('SIGINT');
    STOP_SIGNALS.forEach((signal) => process.on(signal, interruptProgram));
    try {
        return await new Promise((resolve) => {
            child.once('error', (error) => {
                console.error(error.message);
                resolve(1);
            });
            child.once('close', (code) => resolve(code ?? 1));
        });
    }
    finally {
        STOP_SIGNALS.forEach((signal) => process.off(signal, interruptProgram));
    }
}
