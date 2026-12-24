import { buildSync } from 'esbuild';
import { load } from 'js-yaml';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';
import { runWorkflowSteps } from './run-workflow-steps.ts';

interface GamesWorkflow {
    readonly on: {
        readonly workflow_dispatch: { readonly inputs: Readonly<Record<string, object>>; };
    };
    readonly concurrency: object;
    readonly env: { readonly GAMES_SERVER_PATHS: string; };
    readonly jobs: { readonly deploy: { readonly needs: string; readonly if: string; }; };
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
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-games-changes-'));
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

/** Runs the workflow's own decision and returns whether it asks for a rollout, with the summary it wrote. */
async function readDecision(
    context: TestContext,
    history: MainHistory,
    deployed: string,
    running: RunningBuilds
): Promise<{ readonly outputs: string; readonly summary: string; }> {
    const at = (name: string) => path.join(history.directory, name);
    await history.checkOut(deployed);
    await writeFile(at('outputs'), '');
    await writeFile(at('summary'), '');
    await runWorkflowSteps(context, {
        workflow: 'deploy-hetzner-games.yml',
        job: 'changes',
        expressions: { 'inputs.commit': deployed },
        cwd: at('source'),
        environment: {
            PATH: `${at('bin')}:${process.env.PATH}`,
            GITHUB_OUTPUT: at('outputs'),
            GITHUB_STEP_SUMMARY: at('summary'),
            RELIC_BUILD: running.relic,
            AR_EYE_BUILD: running.arEye
        }
    });
    return { outputs: await readFile(at('outputs'), 'utf8'), summary: await readFile(at('summary'), 'utf8') };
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
            expect(decision.summary).toContain('No code the game servers run changed');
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
        const workflow = await readGamesWorkflow();

        expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual(['commit']);
        expect(workflow.jobs.deploy.needs).toBe('changes');
        expect(workflow.jobs.deploy.if).toBe(
            '${{ !cancelled() && (!inputs.only_when_server_changed || needs.changes.outputs.run_rollout == \'true\') }}'
        );
        expect(workflow.concurrency).toEqual({ group: 'hetzner-games-deploy', 'cancel-in-progress': false, queue: 'max' });
    });

    it('counts every source file the two game servers load as their code', async (context) => {
        const paths = (await readGamesWorkflow()).env.GAMES_SERVER_PATHS.trim().split('\n');
        const { stdout } = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['ls-files', '--', ...paths],
            options: { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 }
        });
        const counted = new Set(stdout.trim().split('\n'));
        const loaded = ['relic-hunter-server-v1', 'ar-eye-hunter-server-v1'].flatMap((app) => {
            const { metafile } = buildSync({
                absWorkingDir: repoRoot,
                entryPoints: [`apps/${app}/src/main.ts`],
                bundle: true,
                platform: 'node',
                format: 'esm',
                tsconfig: `apps/${app}/tsconfig.json`,
                external: ['bun', 'bun:*'],
                loader: { '.wasm': 'empty', '.data': 'empty' },
                treeShaking: false,
                write: false,
                metafile: true
            });
            return Object.keys(metafile.inputs).filter((file) => !file.includes('node_modules/'));
        });

        expect(loaded.length).toBeGreaterThan(1_000);
        expect(loaded.filter((file) => !counted.has(file))).toEqual([]);
    });
});
