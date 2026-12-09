import { load } from 'js-yaml';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface DeployWorkflowStep {
    readonly name?: string;
    readonly run?: string;
    readonly env?: Readonly<Record<string, string>>;
}

interface CloudflareWebTarget {
    readonly app: string;
    readonly worker: string;
}

interface DeployWorkflowJob {
    readonly uses?: string;
    readonly needs?: string;
    readonly if?: string;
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

    it('contains only the release-gate, navigation-report observation, and Cloudflare web jobs', async () => {
        const workflow = load(
            await readFile(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8')
        ) as DeployWorkflow;

        expect(Object.keys(workflow.jobs).sort()).toEqual([
            'cloudflare-web',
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

    it('deploys every app that carries a Cloudflare configuration to its configured Worker', async () => {
        const workflow = await readDeployWorkflow();
        const targets = workflow.jobs['cloudflare-web'].strategy?.matrix.include ?? [];
        const configuredApps: CloudflareWebTarget[] = [];
        for (const app of await readdir(path.join(repoRoot, 'apps'))) {
            const config = await readFile(path.join(repoRoot, 'apps', app, 'cloudflare.config.ts'), 'utf8').catch(() => null);
            if (config !== null) {
                configuredApps.push({ app, worker: /name: '([^']+)'/u.exec(config)?.[1] ?? '' });
            }
        }

        expect(targets.map(({ app, worker }) => ({ app, worker })).sort(byApp)).toEqual(configuredApps.sort(byApp));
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
        expect(credentialedSteps[0].run).toMatch(/^npx --yes cf@\d+\.\d+\.\d+ deploy \.\/dist /u);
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

async function readDeployWorkflow(): Promise<DeployWorkflow> {
    return load(await readFile(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8')) as DeployWorkflow;
}
