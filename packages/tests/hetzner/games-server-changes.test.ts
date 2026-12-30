import { load } from 'js-yaml';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { createMainHistory, runAgainstMain, type MainHistory, type MainRun } from './create-main-history.ts';
import { readUncountedServerSources } from './read-uncounted-server-sources.ts';

interface GamesWorkflow {
    readonly on: {
        readonly workflow_dispatch: { readonly inputs: Readonly<Record<string, object>>; };
    };
    readonly concurrency: object;
    readonly env: { readonly GAMES_SERVER_PATHS: string; };
    readonly jobs: { readonly deploy: { readonly needs: string; readonly if: string; }; };
}

interface DecisionInput {
    readonly history: MainHistory;
    readonly deployed: string;
    readonly relic: string;
    readonly arEye: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const serverFile = 'packages/shared/resilience/either.ts';
const pageFile = 'apps/relic-hunters-v1/src/app.tsx';

/** Runs the workflow's own decision and returns whether it asks for a rollout, with the summary it wrote. */
async function readDecision(context: TestContext, input: DecisionInput): Promise<MainRun> {
    return await runAgainstMain(context, input.history, {
        workflow: 'deploy-hetzner-games.yml',
        job: 'changes',
        expressions: { 'inputs.commit': input.deployed },
        deployed: input.deployed,
        running: {
            'https://relic.rallar.intactss.com/api/time': [input.relic],
            'https://ar-eye.rallar.intactss.com/api/time': [input.arEye]
        }
    });
}

async function readGamesWorkflow(): Promise<GamesWorkflow> {
    return load(await readFile(path.join(repoRoot, '.github/workflows/deploy-hetzner-games.yml'), 'utf8')) as GamesWorkflow;
}

describe('the automatic update of the games server', () => {
    it.for([
        { name: 'shared code', file: serverFile },
        { name: 'a migration', file: 'apps/api-v1/prisma/migrations/1/migration.sql' },
        { name: 'the locked dependencies', file: 'package-lock.json' },
        { name: 'the rollout scripts', file: 'scripts/hosted-rallar/controller/08-rollout-controller.sh' }
    ])('rolls out when $name changed since the running build', async ({ file }, context) => {
        const history = await createMainHistory(context);
        const running = await history.commit(pageFile);
        await history.commit(file);
        // The change may come from an earlier merge whose own deployment was replaced or failed.
        const deployed = await history.commit(pageFile);

        const decision = await readDecision(context, { history, deployed, relic: running, arEye: running });
        expect(decision.jobOutputs.run_rollout).toBe('true');
        expect(decision.summary).toContain(running);
    });

    it.for([pageFile, 'packages/shared/README.md', 'packages/shared/resilience/either.test.ts', 'apps/api-v1/test/a/b.ts'])(
        'leaves the servers running when only %s changed, and says so',
        async (file, context) => {
            const history = await createMainHistory(context);
            const running = await history.commit(serverFile);
            const deployed = await history.commit(file);

            const decision = await readDecision(context, { history, deployed, relic: running, arEye: running });
            expect(decision.jobOutputs.run_rollout).toBe('false');
            expect(decision.summary).toContain('No code the game servers run changed');
        }
    );

    it.for(['relic', 'arEye'] as const)('rolls out when only the %s server is behind', async (behind, context) => {
        const history = await createMainHistory(context);
        const old = await history.commit(serverFile);
        const deployed = await history.commit(serverFile);

        const decision = await readDecision(context, { history, deployed, relic: deployed, arEye: deployed, [behind]: old });
        expect(decision.jobOutputs.run_rollout).toBe('true');
    });

    it.for(['unreachable', 'unstated', 'f'.repeat(40)])('rolls out when a server answers %s', async (arEye, context) => {
        const history = await createMainHistory(context);
        const deployed = await history.commit(serverFile);

        const decision = await readDecision(context, { history, deployed, relic: deployed, arEye });
        expect(decision.jobOutputs.run_rollout).toBe('true');
    });

    it.for(['newer', 'unreachable'])('never takes a server back to an older commit, with the other one %s', async (other, context) => {
        const history = await createMainHistory(context);
        const deployed = await history.commit(serverFile);
        const newer = await history.commit(serverFile);

        const decision = await readDecision(context, { history, deployed, relic: newer, arEye: other === 'newer' ? newer : other });
        expect(decision.jobOutputs.run_rollout).toBe('false');
        expect(decision.summary).toContain('newer');
    });

    it('does not leave an older build to a newer commit on main, whose own deployment can stop at a red gate', async (context) => {
        const history = await createMainHistory(context);
        const running = await history.commit(pageFile);
        const deployed = await history.commit(serverFile);
        await history.commit(serverFile);

        const decision = await readDecision(context, { history, deployed, relic: running, arEye: running });
        expect(decision.jobOutputs.run_rollout).toBe('true');
    });

    it('decides only for an automatic update; a run started by hand always rolls out and is never dropped from the queue', async () => {
        const workflow = await readGamesWorkflow();

        expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual(['commit']);
        expect(workflow.jobs.deploy.needs).toBe('changes');
        expect(workflow.jobs.deploy.if).toBe(
            '${{ !cancelled() && (!inputs.only_when_server_changed || needs.changes.outputs.run_rollout == \'true\') }}'
        );
        expect(workflow.concurrency).toEqual({ group: 'hetzner-games-deploy', 'cancel-in-progress': false, queue: 'max' });
    });

    it('counts every source file the two game servers load as their code', async (context) => {
        const { loaded, uncounted } = await readUncountedServerSources(
            context,
            ['apps/relic-hunter-server-v1/src/main.ts', 'apps/ar-eye-hunter-server-v1/src/main.ts'],
            (await readGamesWorkflow()).env.GAMES_SERVER_PATHS
        );

        expect(loaded.length).toBeGreaterThan(1_000);
        expect(uncounted).toEqual([]);
    }, 30_000);
});
