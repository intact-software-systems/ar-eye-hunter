import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { expect, it } from 'vitest';

import {
    runCommandOnFreshDatabase,
    type FreshDatabaseRunDependencies
} from '../../../../scripts/alm-severe-environment/run-command-on-fresh-database.ts';

const SERVER_URL = 'postgres://server/appdb';
const FRESH_URL = 'postgres://server/fresh';
const REPO_ROOT = path.resolve(__dirname, '../../../..');

/** A server with the databases it holds, on which each program ends with the exit code stated. */
function toServer(exitCodes: Readonly<{ migrate: number; command: number; }>) {
    const databases = new Set([SERVER_URL]);
    const ranOn: string[] = [];
    const migrated = new Set<string>();
    const dependencies: FreshDatabaseRunDependencies = {
        withFreshDatabase: async (_, run) => {
            databases.add(FRESH_URL);
            return await run(FRESH_URL).finally(() => databases.delete(FRESH_URL));
        },
        migrate: async (databaseUrl) => {
            migrated.add(databaseUrl);
            return exitCodes.migrate;
        },
        runCommand: async (databaseUrl) => {
            ranOn.push(databases.has(databaseUrl) && migrated.has(databaseUrl) ? databaseUrl : 'no migrated database');
            return exitCodes.command;
        }
    };
    return { databases, ranOn, dependencies };
}

/** The script itself, whose command would leave a word in its output. */
function runScript(databaseUrl: string | undefined) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [
        '--import',
        'tsx',
        'scripts/alm-severe-environment/run-alm-severe-environment.ts',
        'echo',
        'the command ran'
    ], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl } });
    return { status, stdout, stderr };
}

it.each([0, 3])('runs the command on the fresh database once it is migrated, and answers its exit code %i', async (command) => {
    const { databases, ranOn, dependencies } = toServer({ migrate: 0, command });

    expect((await runCommandOnFreshDatabase({ serverUrl: SERVER_URL, dependencies })).right).toBe(command);
    expect(ranOn).toEqual([FRESH_URL]);
    expect([...databases]).toEqual([SERVER_URL]);
});

it('does not run the command where the migrations failed, and says so', async () => {
    const { databases, ranOn, dependencies } = toServer({ migrate: 5, command: 0 });

    expect((await runCommandOnFreshDatabase({ serverUrl: SERVER_URL, dependencies })).left)
        .toContain('migrations of the run\'s fresh database ended with exit code 5');
    expect(ranOn).toEqual([]);
    expect([...databases]).toEqual([SERVER_URL]);
});

it('states the refusal of each address where the server\'s name has two, which the error itself leaves out', async () => {
    const refusals = [new Error('connect ECONNREFUSED ::1:5432'), new Error('connect ECONNREFUSED 127.0.0.1:5432')];
    const dependencies: FreshDatabaseRunDependencies = {
        ...toServer({ migrate: 0, command: 0 }).dependencies,
        withFreshDatabase: async () => {
            throw new AggregateError(refusals);
        }
    };

    expect((await runCommandOnFreshDatabase({ serverUrl: SERVER_URL, dependencies })).left)
        .toContain('connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432');
});

it.each([
    ['no DATABASE_URL', undefined, 'DATABASE_URL is not set'],
    ['a blank DATABASE_URL', ' ', 'DATABASE_URL is not set'],
    // Nothing listens on port 1.
    ['a server that does not answer', 'postgres://app:app@localhost:1/appdb', 'ECONNREFUSED']
])('ends with %s before the command starts, and says why', (_, databaseUrl, reason) => {
    const { status, stdout, stderr } = runScript(databaseUrl);

    expect(status).toBe(1);
    expect(stderr).toContain(reason);
    expect(stderr).not.toContain('app:app');
    expect(stdout).not.toContain('the command ran');
});
