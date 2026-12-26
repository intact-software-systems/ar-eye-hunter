import { buildSync } from 'esbuild';
import { load } from 'js-yaml';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';
import { runWorkflowSteps } from './run-workflow-steps.ts';

interface ServerWorkflow {
    readonly on: {
        readonly workflow_dispatch: { readonly inputs: Readonly<Record<string, object>>; };
        /** Absent for a workflow that another one calls. */
        readonly workflow_run?: object;
    };
    readonly concurrency: object;
    readonly env: Readonly<Record<string, string>>;
    readonly jobs: {
        readonly changes: { readonly if: string; };
        readonly deploy: { readonly needs: string; readonly if: string; };
    };
}

interface MainHistory {
    readonly directory: string;
    /** Merges a file to `main` on GitHub and returns the commit. */
    readonly commit: (file: string) => Promise<string>;
    /** Leaves the clone as `actions/checkout` does: `origin/main` is the run's own commit, also when `main` went on. */
    readonly checkOut: (commit: string) => Promise<void>;
}

interface RunningBuilds {
    readonly relic: string;
    readonly arEye: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const serverFile = 'packages/shared/resilience/either.ts';
const pageFile = 'apps/relic-hunters-v1/src/app.tsx';

async function createMainHistory(context: TestContext): Promise<MainHistory> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-server-changes-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const source = path.join(directory, 'source');
    await mkdir(source);
    await mkdir(path.join(directory, 'bin'));
    await writeFile(
        path.join(directory, 'bin/curl'),
        `#!/usr/bin/env bash
case "\${!#}" in
https://relic.rallar.intactss.com/api/time) build="$RELIC_BUILD" ;;
https://ar-eye.rallar.intactss.com/api/time) build="$AR_EYE_BUILD" ;;
https://control.rallar.intactss.com/health) build="$CONTROL_BUILD" ;;
esac
[[ "$build" != unreachable ]] || exit 22
[[ "$build" == unstated ]] && echo '{"build":null}' || printf '{"build":{"id":"%s"}}' "$build"
`,
        { mode: 0o755 }
    );
    const git = async (...args: readonly string[]) => {
        const result = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', ...args],
            options: { cwd: source, env: { PATH: process.env.PATH } }
        });
        return result.stdout.trim();
    };
    await git('init', '--quiet', '--bare', path.join(directory, 'github'));
    await git('init', '--quiet', '--initial-branch=main');
    await git('remote', 'add', 'origin', path.join(directory, 'github'));
    let revision = 0;
    const commit = async (file: string) => {
        revision += 1;
        await mkdir(path.dirname(path.join(source, file)), { recursive: true });
        await writeFile(path.join(source, file), String(revision));
        await git('add', '.');
        await git('commit', '--quiet', '-m', file);
        await git('push', '--quiet', 'origin', 'main');
        return await git('rev-parse', 'HEAD');
    };
    const checkOut = async (deployed: string) => {
        await git('update-ref', 'refs/remotes/origin/main', deployed);
    };
    return { directory, commit, checkOut };
}

interface ServerUpdate {
    readonly workflow: string;
    /** The expression the workflow takes the commit from. */
    readonly commitExpression: string;
    readonly deployed: string;
    readonly builds: Readonly<Record<string, string>>;
}

/** Runs the workflow's own decision and returns whether it asks for a rollout, with the summary it wrote. */
async function readServerDecision(
    context: TestContext,
    history: MainHistory,
    update: ServerUpdate
): Promise<{ readonly outputs: string; readonly summary: string; }> {
    const at = (name: string) => path.join(history.directory, name);
    await history.checkOut(update.deployed);
    await writeFile(at('outputs'), '');
    await writeFile(at('summary'), '');
    await runWorkflowSteps(context, {
        workflow: update.workflow,
        job: 'changes',
        expressions: { [update.commitExpression]: update.deployed },
        cwd: at('source'),
        environment: {
            PATH: `${at('bin')}:${process.env.PATH}`,
            GITHUB_OUTPUT: at('outputs'),
            GITHUB_STEP_SUMMARY: at('summary'),
            ...update.builds
        }
    });
    return { outputs: await readFile(at('outputs'), 'utf8'), summary: await readFile(at('summary'), 'utf8') };
}

function readDecision(context: TestContext, history: MainHistory, deployed: string, running: RunningBuilds) {
    return readServerDecision(context, history, {
        workflow: 'deploy-hetzner-games.yml',
        commitExpression: 'inputs.commit',
        deployed,
        builds: { RELIC_BUILD: running.relic, AR_EYE_BUILD: running.arEye }
    });
}

function readControlDecision(context: TestContext, history: MainHistory, deployed: string, running: string) {
    return readServerDecision(context, history, {
        workflow: 'deploy-hetzner-control.yml',
        commitExpression: 'github.event.workflow_run.head_sha',
        deployed,
        builds: { CONTROL_BUILD: running }
    });
}

async function readServerWorkflow(name: string): Promise<ServerWorkflow> {
    return load(await readFile(path.join(repoRoot, '.github/workflows', name), 'utf8')) as ServerWorkflow;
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

        const decision = await readDecision(context, history, deployed, { relic: running, arEye: running });
        expect(decision.outputs).toBe('run_rollout=true\n');
        expect(decision.summary).toContain(running);
    });

    it.for([pageFile, 'packages/shared/README.md', 'packages/shared/resilience/either.test.ts', 'apps/api-v1/test/a/b.ts'])(
        'leaves the servers running when only %s changed, and says so',
        async (file, context) => {
            const history = await createMainHistory(context);
            const running = await history.commit(serverFile);
            const deployed = await history.commit(file);

            const decision = await readDecision(context, history, deployed, { relic: running, arEye: running });
            expect(decision.outputs).toBe('run_rollout=false\n');
            expect(decision.summary).toContain('No code the server runs changed');
        }
    );

    it.for(['relic', 'arEye'] as const)('rolls out when only the %s server is behind', async (behind, context) => {
        const history = await createMainHistory(context);
        const old = await history.commit(serverFile);
        const deployed = await history.commit(serverFile);

        const decision = await readDecision(context, history, deployed, { relic: deployed, arEye: deployed, [behind]: old });
        expect(decision.outputs).toBe('run_rollout=true\n');
    });

    it.for(['unreachable', 'unstated', 'f'.repeat(40)])('rolls out when a server answers %s', async (arEye, context) => {
        const history = await createMainHistory(context);
        const deployed = await history.commit(serverFile);

        const decision = await readDecision(context, history, deployed, { relic: deployed, arEye });
        expect(decision.outputs).toBe('run_rollout=true\n');
    });

    it.for(['newer', 'unreachable'])('never takes a server back to an older commit, with the other one %s', async (other, context) => {
        const history = await createMainHistory(context);
        const deployed = await history.commit(serverFile);
        const newer = await history.commit(serverFile);

        const decision = await readDecision(context, history, deployed, { relic: newer, arEye: other === 'newer' ? newer : other });
        expect(decision.outputs).toBe('run_rollout=false\n');
        expect(decision.summary).toContain('newer');
    });

    it('decides only for an automatic update; a run started by hand always rolls out and is never dropped from the queue', async () => {
        const workflow = await readServerWorkflow('deploy-hetzner-games.yml');

        expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual(['commit']);
        expect(workflow.jobs.deploy.needs).toBe('changes');
        expect(workflow.jobs.deploy.if).toBe(
            '${{ !cancelled() && (!inputs.only_when_server_changed || needs.changes.outputs.run_rollout == \'true\') }}'
        );
        expect(workflow.concurrency).toEqual({ group: 'hetzner-games-deploy', 'cancel-in-progress': false, queue: 'max' });
    });
});

describe('the automatic update of the control server', () => {
    it.for([
        { name: 'its own code', file: 'apps/rallar-black-box-control-server/src/main.ts', expected: 'true' },
        { name: 'the recipe schema', file: 'packages/shared-test/rallar-bb-test/schema/a.ts', expected: 'true' },
        { name: 'a page', file: pageFile, expected: 'false' }
    ])('asks for a rollout: $expected, when $name changed', async ({ file, expected }, context) => {
        const history = await createMainHistory(context);
        const running = await history.commit(serverFile);
        const deployed = await history.commit(file);

        expect((await readControlDecision(context, history, deployed, running)).outputs).toBe(`run_rollout=${expected}\n`);
    });

    it('never takes the server back to an older commit', async (context) => {
        const history = await createMainHistory(context);
        const deployed = await history.commit(serverFile);
        const newer = await history.commit(serverFile);

        expect((await readControlDecision(context, history, deployed, newer)).outputs).toBe('run_rollout=false\n');
    });

    it('follows a green deployment of a merge, only while it is switched on; a run started by hand always rolls out', async () => {
        const workflow = await readServerWorkflow('deploy-hetzner-control.yml');

        expect(workflow.on.workflow_run).toEqual({ workflows: ['Deploy Web + API'], types: ['completed'], branches: ['main'] });
        expect(workflow.jobs.changes.if.replace(/\s+/g, ' ')).toBe(
            '${{ github.event_name == \'workflow_run\' && vars.CONTROL_SERVER_AUTOMATIC_UPDATE == \'on\' && ' +
                'github.event.workflow_run.conclusion == \'success\' && github.event.workflow_run.event == \'push\' }}'
        );
        expect(workflow.jobs.deploy.needs).toBe('changes');
        expect(workflow.jobs.deploy.if).toBe(
            '${{ !cancelled() && (github.event_name == \'workflow_dispatch\' || needs.changes.outputs.run_rollout == \'true\') }}'
        );
    });
});

describe('the code an automatic update looks at', () => {
    it.for([
        {
            workflow: 'deploy-hetzner-games.yml',
            variable: 'GAMES_SERVER_PATHS',
            entryPoints: ['apps/relic-hunter-server-v1/src/main.ts', 'apps/ar-eye-hunter-server-v1/src/main.ts'],
            leastFiles: 1_000
        },
        {
            workflow: 'deploy-hetzner-control.yml',
            variable: 'CONTROL_SERVER_PATHS',
            entryPoints: ['apps/rallar-black-box-control-server/src/main.ts'],
            leastFiles: 200
        }
    ])('counts every source file the servers of $workflow load', async ({ workflow, variable, entryPoints, leastFiles }, context) => {
        const paths = (await readServerWorkflow(workflow)).env[variable]!.trim().split('\n');
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['ls-files', '--', ...paths],
            options: { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 }
        });
        const counted = new Set(stdout.trim().split('\n'));
        const { metafile } = buildSync({
            absWorkingDir: repoRoot,
            entryPoints,
            outdir: 'unwritten',
            bundle: true,
            platform: 'node',
            format: 'esm',
            external: ['bun', 'bun:*'],
            loader: { '.wasm': 'empty', '.data': 'empty' },
            treeShaking: false,
            write: false,
            metafile: true
        });
        const loaded = Object.keys(metafile.inputs).filter((file) => !file.includes('node_modules/'));

        expect(loaded.length).toBeGreaterThan(leastFiles);
        expect(loaded.filter((file) => !counted.has(file))).toEqual([]);
    }, 30_000);
});
