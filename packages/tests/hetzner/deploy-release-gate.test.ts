import { load } from 'js-yaml';
import { existsSync } from 'node:fs';
import { chmod, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { publicOrigins } from '../../../scripts/public-apps/public-root.ts';
import { createBuildCheckout } from './create-build-checkout.ts';
import { runOwnedTestProcess } from './owned-test-process.ts';

interface DeployWorkflowStep {
    readonly name?: string;
    readonly run?: string;
    readonly if?: string;
    readonly 'continue-on-error'?: boolean;
    readonly 'timeout-minutes'?: number;
    readonly env?: Readonly<Record<string, string>>;
}

interface CloudflareWebTarget {
    readonly app: string;
    readonly worker: string;
    readonly prebuilt?: boolean;
    readonly api_variable?: string;
    readonly api_base_url?: string;
}

/** The part of an app's `cloudflare.config.ts` that names the Worker it deploys to. */
interface CloudflareConfig {
    readonly worker: {
        readonly name: string;
        readonly domains?: readonly string[];
        readonly workersDev?: boolean;
        readonly entrypoint?: string;
        readonly assets?: { readonly notFoundHandling: string; };
    };
}

interface DeployWorkflowJob {
    readonly uses?: string;
    readonly needs?: string;
    readonly if?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly strategy?: { readonly matrix: { readonly include: readonly CloudflareWebTarget[]; }; };
    readonly steps?: readonly DeployWorkflowStep[];
}

interface DeployWorkflow {
    readonly jobs: Readonly<Record<string, DeployWorkflowJob>>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const releaseGateEnabledCondition = 'if: ${{ github.event_name != \'workflow_dispatch\' || inputs.skip_release_gate != true }}';

function getJobBlock(workflow: string, jobName: string): string {
    const jobStart = workflow.indexOf(`  ${jobName}:\n`);
    expect(jobStart).toBeGreaterThanOrEqual(0);

    const rest = workflow.slice(jobStart);
    const nextJob = rest.slice(`  ${jobName}:\n`.length).match(/\n  [a-z0-9-]+:\n/);
    if (nextJob?.index === undefined) {
        return rest;
    }
    return rest.slice(0, `  ${jobName}:\n`.length + nextJob.index);
}

describe('Deploy workflow release gate', () => {
    it('runs the shared release gate on every main push before production publishes', async () => {
        const workflow = await readFile(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8');

        // What the reusable gate runs is owned by packages/tests/repo/release-gate-lanes.test.ts.
        expect(workflow).toContain('release-gate:');
        expect(workflow).toContain('name: Release Gate');
        expect(getJobBlock(workflow, 'release-gate')).toContain(
            'uses: ./.github/workflows/release-gate.yml'
        );
        expect(getJobBlock(workflow, 'release-gate')).toContain(releaseGateEnabledCondition);
    });

    it('contains only the release-gate, navigation-report observation, Cloudflare web and games server jobs', async () => {
        const workflow = load(
            await readFile(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8')
        ) as DeployWorkflow;

        expect(Object.keys(workflow.jobs).sort()).toEqual([
            'cloudflare-web',
            'games-server',
            'navigation-report-observation',
            'release-gate'
        ]);
    });

    it('builds and deploys the web apps only after the Release Gate accepts the commit', async () => {
        const workflow = await readDeployWorkflow();
        const rebuildingJobs = Object.entries(workflow.jobs)
            .filter(([, job]) => (job.steps ?? []).some((step) => /\bnpm (?:install|ci|run build)\b/u.test(step.run ?? '')))
            .map(([jobName]) => jobName);
        const cloudflareWeb = workflow.jobs['cloudflare-web'];

        expect(rebuildingJobs).toEqual(['cloudflare-web']);
        expect(cloudflareWeb.needs).toBe('release-gate');
        expect(cloudflareWeb.if).toContain('!cancelled()');
        expect(cloudflareWeb.if).toContain('needs.release-gate.result == \'success\'');
        expect(cloudflareWeb.if).toContain('inputs.skip_release_gate == true');
    });

    it('updates the games server to the deployed commit only after every page is live, and not while switched off', async () => {
        const workflow = await readDeployWorkflow();

        expect(workflow.jobs['games-server']).toEqual({
            name: 'Games server',
            needs: 'cloudflare-web',
            if: '${{ !inputs.worker && !cancelled() && needs.cloudflare-web.result == \'success\' && vars.GAMES_SERVER_AUTOMATIC_UPDATE != \'off\' }}',
            uses: './.github/workflows/deploy-hetzner-games.yml',
            with: { commit: '${{ github.sha }}', only_when_server_changed: true },
            // Without it, a called workflow's job does not get the secrets of its environment.
            secrets: 'inherit'
        });
    });

    it('packages every game Worker with its server entry and the shared API', async () => {
        const web = (await readDeployWorkflow()).jobs['cloudflare-web'];
        for (const target of web.strategy?.matrix.include ?? []) {
            const config = await readCloudflareConfig(target.app);
            expect(!!target.prebuilt).toBe(!!config?.worker.entrypoint);
            if (target.prebuilt) {
                expect(target.api_base_url).toBe('https://api.rallar.intactss.com');
            }
        }
    });

    it('deploys every app that carries a Cloudflare configuration to its configured Worker', async () => {
        const workflow = await readDeployWorkflow();
        const targets = workflow.jobs['cloudflare-web'].strategy?.matrix.include ?? [];
        const configuredApps: CloudflareWebTarget[] = [];
        for (const app of await readdir(path.join(repoRoot, 'apps'))) {
            const config = await readCloudflareConfig(app);
            if (config !== undefined) {
                configuredApps.push({ app, worker: config.worker.name });
            }
        }

        expect(targets.map(({ app, worker }) => ({ app, worker })).sort(byApp)).toEqual(configuredApps.sort(byApp));
    });

    it('serves every web app on its own public domain and still on its workers.dev address', async () => {
        const targets = (await readDeployWorkflow()).jobs['cloudflare-web'].strategy?.matrix.include ?? [];
        const domains: string[] = [];
        for (const { app, worker } of targets) {
            const config = await readCloudflareConfig(app);
            const [address] = publicOrigins(worker);
            expect(config?.worker).toMatchObject({ domains: [new URL(address).hostname], workersDev: true });
            domains.push(...config?.worker.domains ?? []);
        }

        expect(new Set(domains).size).toBe(targets.length);
    });

    it('deploys Fjordfall once with the hosted API and SPA navigation fallback', async () => {
        const workflow = await readDeployWorkflow();
        const targets = workflow.jobs['cloudflare-web'].strategy?.matrix.include ?? [];
        expect(targets.filter((target) => target.app === 'fjordfall')).toEqual([{
            app: 'fjordfall',
            worker: 'fjordfall',
            api_variable: 'VITE_RALLAR_API_BASE_URL',
            api_base_url: 'https://api.rallar.intactss.com'
        }]);
        const config = await readCloudflareConfig('fjordfall');
        expect(config?.worker.assets?.notFoundHandling).toBe('single-page-application');
    });

    // Each page states the commit it was built from, so a page can tell when a newer server build replaced its own.
    it('builds every web app with the checkout\'s build baked in', async (context) => {
        const workflow = await readDeployWorkflow();
        const job = workflow.jobs['cloudflare-web'];
        const build = (job.steps ?? []).find((step) => step.name === 'Build for production');
        const checkout = await createBuildCheckout(context);
        const npm = path.join(checkout.directory, 'npm');
        await writeFile(npm, '#!/usr/bin/env bash\nprintf "%s %s %s\\n" "$RALLAR_BUILD_ID" "$RALLAR_BUILD_COMMITTED_AT_EPOCH_MS" "$*"\n');
        await chmod(npm, 0o755);

        for (const target of job.strategy?.matrix.include ?? []) {
            const script = (build?.run ?? '').replace(
                /\$\{\{ matrix\.([a-z_]+) \}\}/gu,
                (_match, key: keyof CloudflareWebTarget) => String(target[key] ?? '')
            );
            const { stdout } = await runOwnedTestProcess(context, {
                executable: 'bash',
                args: ['-e', '-c', script],
                options: { cwd: checkout.directory, env: { PATH: `${checkout.directory}:${process.env.PATH}` } }
            });

            expect(stdout).toBe(`${checkout.commitId} ${checkout.committedAtEpochMs} run build\n`);
        }
    });

    it('builds each prebuilt page for the API its Worker relays to', async (context) => {
        const job = (await readDeployWorkflow()).jobs['cloudflare-web'];
        const steps = job.steps ?? [];
        expect(job.env?.GAME_API_TARGET).toBe(
            '${{ matrix.prebuilt && vars[matrix.api_variable] || matrix.api_base_url }}'
        );
        expect(steps.filter((step) => step.env?.GAME_API_TARGET !== undefined)).toEqual([]);

        const checkout = await createBuildCheckout(context);
        const npm = path.join(checkout.directory, 'npm');
        await writeFile(npm, '#!/usr/bin/env bash\nprintf "%s" "${!PAGE_API_VARIABLE}"\n');
        await chmod(npm, 0o755);
        const build = steps.find((step) => step.name === 'Build for production')?.run ?? '';
        for (const { api_variable } of (job.strategy?.matrix.include ?? []).filter((target) => target.prebuilt)) {
            const { stdout } = await runOwnedTestProcess(context, {
                executable: 'bash',
                args: ['-e', '-c', build.replaceAll('${{ matrix.api_variable }}', String(api_variable))],
                options: {
                    cwd: checkout.directory,
                    env: {
                        PATH: `${checkout.directory}:${process.env.PATH}`,
                        PAGE_API_VARIABLE: String(api_variable),
                        GAME_API_TARGET: 'https://chosen.synthetic.invalid'
                    }
                }
            });
            expect(stdout).toBe('https://chosen.synthetic.invalid');
        }
    });

    it('adds the files of older builds before it deploys, and deploys without them when that fails', async () => {
        const steps = (await readDeployWorkflow()).jobs['cloudflare-web'].steps ?? [];
        const names = steps.map((step) => step.name);
        const keep = steps[names.indexOf('Keep the files of older builds')];

        expect(names.slice(-4)).toEqual(['Build for production', 'Keep the files of older builds', 'Package game Worker', 'Deploy']);
        expect(keep['continue-on-error']).toBe(true);
        // Well inside the job's 20 minutes, so a hanging read cannot use up the deployment's time.
        expect(keep['timeout-minutes']).toBeLessThanOrEqual(5);
    });

    it('deploys every Worker by default and only the selected Worker on targeted runs', async () => {
        const web = (await readDeployWorkflow()).jobs['cloudflare-web'];
        const deploy = web.steps?.find((step) => step.name === 'Deploy');
        expect(deploy?.if).toBe('${{ !inputs.worker || inputs.worker == matrix.worker }}');
    });

    it('rejects unknown manual targets before passing credentials', async (context) => {
        const web = (await readDeployWorkflow()).jobs['cloudflare-web'];
        const check = web.steps?.find((step) => step.name === 'Check manual Worker selection');
        expect(check?.if).toBe('inputs.worker');
        const select = (requested: string) =>
            runOwnedTestProcess(context, {
                executable: 'bash',
                args: ['-e', '-c', check?.run ?? ''],
                options: {
                    cwd: repoRoot,
                    env: {
                        PATH: process.env.PATH,
                        REQUESTED_WORKER: requested
                    }
                }
            });
        await expect(select('missing-worker')).rejects.toThrow('Unknown production Worker');
        await select('rallar-game-night');
    });

    it('hands Cloudflare credentials only to the deploy step', async () => {
        const workflow = await readDeployWorkflow();
        const steps = workflow.jobs['cloudflare-web'].steps ?? [];
        const credentialedSteps = steps.filter((step) => step.env?.CLOUDFLARE_API_TOKEN !== undefined);

        expect(credentialedSteps.map((step) => step.name)).toEqual(['Deploy']);
        expect(credentialedSteps[0].env).toEqual({
            CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
            CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}'
        });
        expect(credentialedSteps[0].run).toContain('matrix.prebuilt && \'--prebuilt\' || \'./dist\'');
        expect(steps.find((step) => step.name === 'Package game Worker')?.run).toBe('node ../../scripts/game-worker/build.ts');
    });

    it('defaults manual release-gate skipping off while keeping push-to-main deploys gated', async () => {
        const workflow = await readFile(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8');

        expect(workflow).toContain('push:\n    branches:\n      - main');
        expect(workflow).toContain('workflow_dispatch:\n    inputs:');
        expect(workflow).toContain('skip_release_gate:');
        expect(workflow).toContain('Skip release gate validation for this manual deploy');
        expect(workflow).toContain('default: false');
        expect(workflow).toContain('type: boolean');
        expect(getJobBlock(workflow, 'release-gate')).toContain(releaseGateEnabledCondition);
        expect(workflow).not.toContain('pull_request:');
    });

    it('documents gated Cloudflare deploys and Hetzner server hosting', async () => {
        const runbook = await readFile(path.join(repoRoot, 'docs/production-deployment.md'), 'utf8');

        for (
            const requirement of [
                'only after its Release Gate passes',
                'Cloudflare Git integration is off',
                'Branch Release Gate',
                'Hetzner'
            ]
        ) {
            expect(runbook.replace(/\s+/g, ' ')).toContain(requirement);
        }
    });
});

function byApp(left: CloudflareWebTarget, right: CloudflareWebTarget): number {
    return left.app.localeCompare(right.app);
}

async function readCloudflareConfig(app: string): Promise<CloudflareConfig | undefined> {
    const file = path.join(repoRoot, 'apps', app, 'cloudflare.config.ts');
    if (!existsSync(file)) {
        return undefined;
    }
    const loaded = await import(pathToFileURL(file).href) as { readonly default: CloudflareConfig; };
    return loaded.default;
}

async function readDeployWorkflow(): Promise<DeployWorkflow> {
    return load(await readFile(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8')) as DeployWorkflow;
}
