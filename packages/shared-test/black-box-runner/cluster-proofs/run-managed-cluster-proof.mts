import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    parseApiV1BlackBoxArgs,
    toApiV1BlackBoxEnvironment,
    toApiV1ServerCommand,
    toManagedApiServerPlans
} from '../api-v1-black-box-run.mts';
import { managedApiDiagnosticSecrets, waitForManagedApiReady } from '../managed-api/api-v1-managed-api-readiness.mts';
import { withManagedPostgresRunDatabase } from '../managed-api/api-v1-managed-postgres-run-database.mts';
import { startManagedApiServer, stopManagedApiServer } from '../managed-api/api-v1-managed-process-lifecycle.mts';
import { createManagedReplicaLinkEnvironment } from '../managed-api/create-managed-replica-link-environment.mts';
import { toManagedApiDatabaseUrl } from '../managed-api/managed-api-database-sessions.mts';
import {
    withManagedApiServerPlans,
    type ManagedApiServerLifecycleControls,
    type ManagedApiServerPlan
} from '../managed-api/with-managed-api-server-plans.mts';

export namespace ManagedClusterProof {
    export interface Input {
        /** The Postgres `application_name` prefix each process connects under, suffixed with its port. */
        readonly applicationNamePrefix: string;
        readonly environmentOverrides?: Readonly<Record<string, string>>;
        /**
         * Absent, the primary alone runs the queue workers. `every-process` is for a proof that faults a process
         * and needs it to hold the work a production process holds.
         */
        readonly queueWorkers?: 'every-process';
        /**
         * `configured` gives every process the settings of a replica link, with certificates made for the run.
         * Any proof gets them as well when `RALLAR_BB_REPLICA_LINKS=1`, to show it passes with the links on.
         */
        readonly replicaLinks?: 'configured';
        readonly runScenario: (scenario: ScenarioInput) => Promise<void>;
    }

    export interface ScenarioInput {
        readonly plans: readonly ManagedApiServerPlan[];
        readonly controls: ManagedApiServerLifecycleControls;
        readonly databaseUrl: string;
        readonly artifactDir: string;
    }
}

/**
 * Three api-v1 processes on one fresh migrated Postgres database, queue workers on the primary only unless the
 * proof asks for them on every process;
 * answers the run's artifact directory once the scenario passed.
 */
export async function runManagedClusterProof(input: ManagedClusterProof.Input): Promise<string> {
    const options = parseApiV1BlackBoxArgs(process.argv.slice(2));
    assert.ok(options.backend === 'postgres' && options.secondaryPort && options.tertiaryPort && !options.recipesOnly);
    const environment = toApiV1BlackBoxEnvironment(options, { ...process.env, ...input.environmentOverrides });
    const artifactDir = resolve(options.artifactDir, environment.RALLAR_BB_EXECUTION_TOKEN!);
    const repoRootPath = fileURLToPath(new URL('../../../../', import.meta.url));
    await mkdir(artifactDir, { recursive: true });
    await withManagedPostgresRunDatabase(environment.DATABASE_URL!, options.runId, async (databaseUrl) => {
        const env = { ...environment, DATABASE_URL: databaseUrl };
        const migration = Bun.spawn({
            cmd: ['npm', 'run', 'db:migrate'],
            cwd: repoRootPath,
            env,
            stdout: 'ignore',
            stderr: 'inherit'
        });
        assert.deepEqual(await migration.exited, 0);
        const withLinks = input.replicaLinks === 'configured' || environment.RALLAR_BB_REPLICA_LINKS === '1';
        const toLinkEnvironment = withLinks
            ? createManagedReplicaLinkEnvironment(artifactDir, environment)
            : () => ({});
        const plans = toManagedApiServerPlans(options, env, artifactDir)
            .map((plan, index) => labelProofPlan(plan, index, input))
            .map((plan) => ({ ...plan, env: { ...plan.env, ...toLinkEnvironment(plan.port) } }));
        await withManagedApiServerPlans({
            plans,
            serverCommand: toApiV1ServerCommand(options),
            repoRootPath,
            artifactDir
        }, {
            writeEmptyLogFile: (path) => writeFile(path, ''),
            startServer: startManagedApiServer,
            waitForReady: waitForManagedApiReady,
            toDiagnosticSecrets: managedApiDiagnosticSecrets,
            runRecipes: (controls) => input.runScenario({ plans, controls, databaseUrl, artifactDir }),
            verifyFairness: async () => {},
            stopServer: stopManagedApiServer
        });
    });
    return artifactDir;
}

function labelProofPlan(
    plan: ManagedApiServerPlan,
    index: number,
    { applicationNamePrefix, queueWorkers }: ManagedClusterProof.Input
): ManagedApiServerPlan {
    return {
        ...plan,
        env: {
            ...plan.env,
            DATABASE_URL: toManagedApiDatabaseUrl(plan.env.DATABASE_URL!, `${applicationNamePrefix}-${plan.port}`),
            RALLAR_SERVER_CLOCK_PEER_ID: `${applicationNamePrefix}-${plan.port}`,
            RALLAR_API_QUEUE_WORKERS: index === 0 || queueWorkers === 'every-process' ? 'enabled' : 'disabled'
        }
    };
}
