import { load } from 'js-yaml';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface WorkflowStep {
    readonly 'continue-on-error'?: boolean;
    readonly env?: Readonly<Record<string, string>>;
    readonly if?: string;
    readonly name?: string;
    readonly run?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, string>>;
}

interface WorkflowJob {
    readonly steps: readonly WorkflowStep[];
}

interface WorkflowDocument {
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

interface ObservationWorkflowJob extends WorkflowJob {
    readonly 'continue-on-error'?: boolean;
    readonly env?: Readonly<Record<string, string>>;
}

interface ObservationWorkflowDocument {
    readonly jobs: Readonly<Record<string, ObservationWorkflowJob>>;
}

interface ActionInput {
    readonly default: string;
}

interface ActionRuns {
    readonly steps: readonly WorkflowStep[];
}

interface ActionDocument {
    readonly inputs: Readonly<Record<string, ActionInput>>;
    readonly runs: ActionRuns;
}

interface WorkflowCallInput {
    readonly description: string;
    readonly required: boolean;
    readonly default: string;
    readonly type: string;
}

interface CallableWorkflowDocument extends WorkflowDocument {
    readonly on: Readonly<{ workflow_call: Readonly<{ inputs: Readonly<Record<string, WorkflowCallInput>>; }>; }>;
}

/** A job that calls a reusable workflow, or one with steps; `with` values are strings, numbers or booleans. */
interface CallingWorkflowJob {
    readonly steps: readonly WorkflowStep[];
    readonly with?: Readonly<Record<string, string | number | boolean>>;
}

interface CallingWorkflowDocument {
    readonly jobs: Readonly<Record<string, CallingWorkflowJob>>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const STORED_ROW_SHAPE_COMMAND = 'node scripts/stored-row-shape-check/check-stored-row-shapes.ts';
const LANE_SETUP_ACTION = './.github/actions/release-gate-setup';
const githubAutomationRoots = ['.github/actions', '.github/workflows'] as const;
const requiredActionReferences = {
    checkout: 'actions/checkout@v7',
    'setup-node': 'actions/setup-node@v7',
    'upload-artifact': 'actions/upload-artifact@v7'
} as const;

type GovernedActionName = keyof typeof requiredActionReferences;

async function findYamlFiles(relativeDirectory: string): Promise<string[]> {
    const entries = await readdir(path.join(repoRoot, relativeDirectory), {
        withFileTypes: true
    });
    const files: string[] = [];

    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
        const relativePath = path.join(relativeDirectory, entry.name);

        if (entry.isDirectory()) {
            files.push(...(await findYamlFiles(relativePath)));
            continue;
        }

        if (/\.ya?ml$/u.test(entry.name)) {
            files.push(relativePath);
        }
    }

    return files;
}

function sourceLine(source: string, offset: number): number {
    return source.slice(0, offset).split('\n').length;
}

describe('GitHub Actions runtime governance', () => {
    it('resolves an immutable merge-base range and invokes both changed checkers directly', async () => {
        const releaseGate = await readFile(
            path.join(repoRoot, '.github/workflows/release-gate.yml'),
            'utf8'
        );

        expect(releaseGate).toContain('node scripts/resolve-changed-review-range.mjs');
        expect(releaseGate).toContain('tee -a "$GITHUB_OUTPUT"');
        expect(releaseGate).toContain('steps.changed_review_range.outputs.base');
        expect(releaseGate).toContain('steps.changed_review_range.outputs.head');
        expect(releaseGate).toContain('node scripts/check-changed-repo-style.mjs');
        expect(releaseGate).toContain('node scripts/check-test-structure-coupling.mjs --changed');
        expect(releaseGate).not.toContain('npm run check:test-structure-coupling');
    });

    it('runs the stored-row shape check on every pull request base, which the skip label does not clear (D1137)', async () => {
        const releaseGate = await readYaml<CallableWorkflowDocument>('.github/workflows/release-gate.yml');
        const branchGate = await readYaml<CallingWorkflowDocument>('.github/workflows/branch-release-gate.yml');
        const deploy = await readYaml<CallingWorkflowDocument>('.github/workflows/deploy.yml');
        const steps = releaseGate.jobs.checks.steps;
        const couplingIndex = steps.findIndex((step) => step.run?.startsWith('node scripts/check-test-structure-coupling.mjs'));
        const shapeIndex = steps.findIndex((step) => step.run?.startsWith(STORED_ROW_SHAPE_COMMAND));
        const shapeStep = steps[shapeIndex];

        expect(releaseGate.on.workflow_call.inputs.pull_request_base).toEqual({
            description: expect.any(String),
            required: false,
            default: '',
            type: 'string'
        });
        expect(shapeIndex).toBeGreaterThan(couplingIndex);
        expect(couplingIndex).toBeGreaterThan(-1);
        expect(shapeStep?.if).toBe('${{ inputs.pull_request_base != \'\' }}');
        expect(shapeStep?.run).toBe(`${STORED_ROW_SHAPE_COMMAND} "\${{ inputs.pull_request_base }}" HEAD`);
        expect(branchGate.jobs['release-gate'].with?.pull_request_base).toBe('${{ github.event.pull_request.base.sha }}');
        expect(deploy.jobs['release-gate'].with).not.toHaveProperty('pull_request_base');
    });

    it('runs the stored-row shape check in the draft checks, so a draft sees its failure before ready (D1137)', async () => {
        const branchGate = await readYaml<CallingWorkflowDocument>('.github/workflows/branch-release-gate.yml');
        const steps = branchGate.jobs['draft-checks'].steps;
        const checkout = steps.find((step) => step.uses === 'actions/checkout@v7');
        const installIndex = steps.findIndex((step) => step.run === 'npm ci');
        const shapeIndex = steps.findIndex((step) => step.run?.startsWith(STORED_ROW_SHAPE_COMMAND));

        expect(checkout?.with?.['fetch-depth']).toBe(0);
        expect(shapeIndex).toBeGreaterThan(installIndex);
        expect(installIndex).toBeGreaterThan(-1);
        expect(steps[shapeIndex]?.run).toBe(
            `${STORED_ROW_SHAPE_COMMAND} "\${{ github.event.pull_request.base.sha }}" "\${{ github.event.pull_request.head.sha }}"`
        );
    });

    it('keeps the IDE navigation report out of the blocking Static checks lane', async () => {
        const releaseGate = await readYaml<WorkflowDocument>('.github/workflows/release-gate.yml');
        const steps = releaseGate.jobs.checks.steps;
        const setupIndex = steps.findIndex((step) => step.uses === LANE_SETUP_ACTION);
        const changedStyleIndex = steps.findIndex((step) => step.run?.startsWith('node scripts/check-changed-repo-style.mjs'));

        expect(steps.map((step) => step.run)).not.toContain('npm run check:repo-style:navigation-details');
        expect(setupIndex).toBeGreaterThan(-1);
        expect(changedStyleIndex).toBeGreaterThan(setupIndex);
    });

    it('reports IDE navigation in a non-blocking reusable workflow after lane setup', async () => {
        const observation = await readYaml<ObservationWorkflowDocument>('.github/workflows/navigation-report-observation.yml');
        const job = observation.jobs['navigation-report'];
        const steps = job.steps;
        const setupIndex = steps.findIndex((step) => step.uses === LANE_SETUP_ACTION);
        const navigationIndex = steps.findIndex((step) => step.run === 'npm run check:repo-style:navigation-details');

        expect(job['continue-on-error']).toBe(true);
        expect(job.env?.['NODE_OPTIONS']).toBe('--max-old-space-size=6144');
        expect(setupIndex).toBeGreaterThan(-1);
        expect(navigationIndex).toBeGreaterThan(setupIndex);
    });

    it('installs Bun through the shared setup action without a separate cache step', async () => {
        const releaseGate = await readYaml<WorkflowDocument>('.github/workflows/release-gate.yml');
        const setup = await readYaml<ActionDocument>('.github/actions/release-gate-setup/action.yml');
        const setupBunStep = setup.runs.steps.find((step) => step.uses === 'oven-sh/setup-bun@v2');
        const setupSteps = Object.values(releaseGate.jobs).flatMap((job) => job.steps).filter((step) => step.uses === LANE_SETUP_ACTION);
        const bunLanes = setupSteps.filter((step) => step.with?.['bun'] === 'true');

        expect(setupBunStep).toMatchObject({
            if: '${{ inputs.bun == \'true\' }}'
        });
        expect(setup.inputs['bun-version'].default).toBe('1.4.4');
        // node_modules, the Playwright apt archives, and the Playwright Chromium browser each cache through a
        // restore/save pair, in that install order. Nothing else is cached by the shared action.
        expect(setup.runs.steps.flatMap((step) => step.uses?.startsWith('actions/cache') ? [step.uses] : [])).toEqual([
            'actions/cache/restore@v6',
            'actions/cache/save@v6',
            'actions/cache/restore@v6',
            'actions/cache/restore@v6',
            'actions/cache/save@v6',
            'actions/cache/save@v6'
        ]);
        expect(bunLanes.length).toBeGreaterThan(0);
        for (const job of Object.values(releaseGate.jobs)) {
            expect(job.steps[0]).toMatchObject({
                uses: 'actions/checkout@v7',
                with: { ref: '${{ github.event_name == \'workflow_dispatch\' && github.sha || inputs.candidate_ref }}' }
            });
            expect(job.steps.filter((step) => step.uses === 'actions/cache@v6')).toEqual([]);
        }
    });

    it('caches the Playwright apt archives around the install without letting the cache fail or stall a lane', async () => {
        const setup = await readYaml<ActionDocument>('.github/actions/release-gate-setup/action.yml');
        const steps = setup.runs.steps;
        const indexOf = (name: string): number => steps.findIndex((step) => step.name === name);
        const keyIndex = indexOf('Resolve the Playwright apt archive cache key');
        const restoreIndex = indexOf('Restore the Playwright apt archives');
        const offerIndex = indexOf('Offer the cached Playwright apt archives to apt');
        const installIndex = indexOf('Install Playwright Chromium');
        const collectIndex = indexOf('Collect the Playwright apt archives');
        const saveIndex = indexOf('Save the Playwright apt archives');
        const cacheSteps = [keyIndex, restoreIndex, offerIndex, collectIndex, saveIndex].map((index) => steps[index]);
        const onMiss = 'steps.playwright-apt-cache.outputs.cache-hit != \'true\'';
        const keyLine = steps[keyIndex]?.run?.split('\n').find((line) => line.includes('key='));

        expect(keyIndex).toBeGreaterThan(-1);
        expect(restoreIndex).toBeGreaterThan(keyIndex);
        expect(offerIndex).toBeGreaterThan(restoreIndex);
        expect(installIndex).toBeGreaterThan(offerIndex);
        expect(collectIndex).toBeGreaterThan(installIndex);
        expect(saveIndex).toBeGreaterThan(collectIndex);
        // The install's own behavior is pinned in release-gate-setup-playwright-install.test.ts.
        expect(steps[installIndex]?.run).toContain('npx playwright install --with-deps chromium');
        expect(steps[installIndex]?.['continue-on-error']).toBeUndefined();
        expect(steps[restoreIndex]?.uses).toBe('actions/cache/restore@v6');
        expect(steps[restoreIndex]?.env).toEqual({ SEGMENT_DOWNLOAD_TIMEOUT_MINS: '1' });
        expect(steps[saveIndex]?.uses).toBe('actions/cache/save@v6');
        expect(steps[saveIndex]?.with).toEqual(steps[restoreIndex]?.with);
        expect(steps[restoreIndex]?.with?.['path']).toBe('~/.cache/playwright-apt-archives');
        expect(steps[collectIndex]?.if).toContain(onMiss);
        expect(steps[saveIndex]?.if).toContain(onMiss);
        expect(steps[saveIndex]?.if).toContain('steps.playwright-apt-collect.outputs.collected == \'true\'');
        // The key names only the runner, its image and the locked Playwright version: nothing that changes per run.
        expect([...(keyLine ?? '').matchAll(/\$\{(\w+)/gu)].map((match) => match[1])).toEqual([
            'RUNNER_OS',
            'RUNNER_ARCH',
            'ImageOS',
            'ImageVersion',
            'playwright_version'
        ]);
        for (const step of cacheSteps) {
            expect(step?.if).toContain('inputs.playwright == \'true\'');
            expect(step?.['continue-on-error']).toBe(true);
        }
    });

    it('caches node_modules and the Playwright Chromium browser around their install steps', async () => {
        const setup = await readYaml<ActionDocument>('.github/actions/release-gate-setup/action.yml');
        const steps = setup.runs.steps;
        const indexOf = (name: string): number => steps.findIndex((step) => step.name === name);
        const nodeModulesRestore = indexOf('Restore node_modules');
        const installDependencies = indexOf('Install dependencies');
        const nodeModulesSave = indexOf('Save node_modules');
        const browserRestore = indexOf('Restore the Playwright Chromium browser');
        const installChromium = indexOf('Install Playwright Chromium');
        const browserSave = indexOf('Save the Playwright Chromium browser');
        const nodeModulesMiss = 'steps.node-modules-cache.outputs.cache-hit != \'true\'';
        const browserMiss = 'steps.playwright-browser-cache.outputs.cache-hit != \'true\'';
        const nodeModulesKeyLine = steps[indexOf('Resolve the node_modules cache key')]?.run?.split('\n').find((line) => line.includes('key='));

        expect(nodeModulesRestore).toBeGreaterThan(-1);
        expect(installDependencies).toBeGreaterThan(nodeModulesRestore);
        expect(nodeModulesSave).toBeGreaterThan(installDependencies);
        expect(steps[installDependencies]?.if).toContain(nodeModulesMiss);
        expect(steps[nodeModulesSave]?.if).toContain(nodeModulesMiss);
        expect(steps[nodeModulesSave]?.uses).toBe('actions/cache/save@v6');
        expect(nodeModulesKeyLine).toContain('node-modules-');
        expect(nodeModulesKeyLine).toContain('lock_sha');

        expect(browserRestore).toBeGreaterThan(-1);
        expect(installChromium).toBeGreaterThan(browserRestore);
        expect(browserSave).toBeGreaterThan(installChromium);
        expect(steps[browserRestore]?.with?.['path']).toBe('~/.cache/ms-playwright');
        expect(steps[browserRestore]?.env).toEqual({ SEGMENT_DOWNLOAD_TIMEOUT_MINS: '3' });
        expect(steps[browserSave]?.uses).toBe('actions/cache/save@v6');
        expect(steps[browserSave]?.if).toContain(browserMiss);
    });

    it('caches every node_modules folder that npm ci installs, so a hit restores the whole tree', async () => {
        const setup = await readYaml<ActionDocument>('.github/actions/release-gate-setup/action.yml');
        const pathOf = (name: string): readonly string[] =>
            (setup.runs.steps.find((step) => step.name === name)?.with?.['path'] ?? '').split('\n').filter(Boolean);
        const lock = JSON.parse(await readFile(path.join(process.cwd(), 'package-lock.json'), 'utf8')) as {
            readonly packages: Readonly<Record<string, object>>;
        };
        const installedFolders = new Set(
            Object.keys(lock.packages)
                .filter((key) => key.includes('node_modules/'))
                .map((key) => key.slice(0, key.indexOf('node_modules/') + 'node_modules'.length))
        );
        const cached = pathOf('Restore node_modules');

        expect([...installedFolders]).toEqual(expect.arrayContaining(['node_modules', 'apps/api-v1/node_modules']));
        expect(pathOf('Save node_modules')).toEqual(cached);
        for (const folder of installedFolders) {
            expect(cached.some((pattern) => path.matchesGlob(folder, pattern)), folder).toBe(true);
        }
    });

    it('uses the exact merge base when the trusted base tip has diverged', async () => {
        const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'rallar-changed-review-range-'));
        try {
            runGit(fixtureRoot, ['init']);
            runGit(fixtureRoot, ['config', 'user.email', 'test@example.com']);
            runGit(fixtureRoot, ['config', 'user.name', 'Test User']);
            mkdirSync(path.join(fixtureRoot, 'scripts'), { recursive: true });
            writeFileSync(path.join(fixtureRoot, 'contract.txt'), 'common\n');
            runGit(fixtureRoot, ['add', '.']);
            runGit(fixtureRoot, ['commit', '-m', 'common']);
            const common = runGit(fixtureRoot, ['rev-parse', 'HEAD']).trim();
            runGit(fixtureRoot, ['branch', 'feature']);
            writeFileSync(path.join(fixtureRoot, 'base.txt'), 'advanced base\n');
            runGit(fixtureRoot, ['add', '.']);
            runGit(fixtureRoot, ['commit', '-m', 'advance trusted base']);
            const trustedBaseTip = runGit(fixtureRoot, ['rev-parse', 'HEAD']).trim();
            runGit(fixtureRoot, ['switch', 'feature']);
            writeFileSync(path.join(fixtureRoot, 'feature.txt'), 'candidate\n');
            runGit(fixtureRoot, ['add', '.']);
            runGit(fixtureRoot, ['commit', '-m', 'candidate']);
            const candidateHead = runGit(fixtureRoot, ['rev-parse', 'HEAD']).trim();

            const output = execFileSync(
                process.execPath,
                [
                    path.join(repoRoot, 'scripts/resolve-changed-review-range.mjs'),
                    trustedBaseTip,
                    candidateHead
                ],
                { cwd: fixtureRoot, encoding: 'utf8' }
            );

            expect(output).toContain(`trusted_base_tip=${trustedBaseTip}`);
            expect(output).toContain(`base=${common}`);
            expect(output).toContain(`head=${candidateHead}`);
            expect(output).not.toContain(`base=${trustedBaseTip}`);
        }
        finally {
            await rm(fixtureRoot, { recursive: true, force: true });
        }
    });

    it('cannot bypass structure review by replacing the package script with a no-op', async () => {
        const releaseGate = await readFile(
            path.join(repoRoot, '.github/workflows/release-gate.yml'),
            'utf8'
        );
        const structureCommand = releaseGate.match(
            /node scripts\/check-test-structure-coupling\.mjs\s+--changed/u
        )?.[0];

        expect(structureCommand).toBeDefined();
        expect(structureCommand).not.toContain('npm run');
        expect(structureCommand).not.toContain('check:test-structure-coupling');
    });

    it('uses the Node 24 action releases throughout executable automation', async () => {
        const yamlFiles = (await Promise.all(githubAutomationRoots.map(findYamlFiles))).flat();
        const observedActions = new Set<GovernedActionName>();
        const violations: string[] = [];
        const actionReference = /uses:\s*actions\/(checkout|setup-node|upload-artifact)@([^\s#'"]+)/gu;

        for (const relativePath of yamlFiles) {
            const source = await readFile(path.join(repoRoot, relativePath), 'utf8');

            for (const match of source.matchAll(actionReference)) {
                const actionName = match[1] as GovernedActionName;
                const actualReference = `actions/${actionName}@${match[2]}`;
                const expectedReference = requiredActionReferences[actionName];

                observedActions.add(actionName);

                if (actualReference !== expectedReference) {
                    violations.push(
                        `${relativePath}:${sourceLine(source, match.index)} uses ${actualReference}; expected ${expectedReference}`
                    );
                }
            }
        }

        expect([...observedActions].sort()).toEqual(Object.keys(requiredActionReferences).sort());
        expect(violations).toEqual([]);
    });
});

function runGit(root: string, args: readonly string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

async function readYaml<T>(relativePath: string): Promise<T> {
    return load(await readFile(path.join(repoRoot, relativePath), 'utf8')) as T;
}
