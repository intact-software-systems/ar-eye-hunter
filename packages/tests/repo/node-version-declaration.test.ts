import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface RootPackage {
    readonly engines?: Readonly<Record<string, string>>;
}

interface AutomationStep {
    readonly uses?: string;
    readonly with?: Readonly<Record<string, string | number | boolean>>;
}

interface AutomationStepOwner {
    readonly steps?: readonly AutomationStep[];
}

interface AutomationDocument {
    readonly jobs?: Readonly<Record<string, AutomationStepOwner>>;
    readonly runs?: AutomationStepOwner;
}

const repoRoot = path.resolve(__dirname, '../../..');
const githubAutomationRoot = '.github';
const thisTestFile = 'packages/tests/repo/node-version-declaration.test.ts';
// Every Vitest configuration that loads `packages/tests/setup-vitest.ts`, which installs the polyfill.
const polyfillingConfigs = ['vitest.config.ts', 'packages/tests/shared-server/vitest.bun.config.mjs'];

interface TestListing {
    readonly status: number | null;
    readonly output: string;
}

// Starts Vitest on this file's own listing under a Node that reports the given major of itself.
function listTestsAsNode(reportedMajor: number, config: string): TestListing {
    const reportVersion = `data:text/javascript,Object.defineProperty(process.versions,'node',{value:'${reportedMajor}.9.0'})`;
    const listing = spawnSync(
        process.execPath,
        ['--import', reportVersion, 'node_modules/vitest/vitest.mjs', 'list', '--config', config, thisTestFile],
        { cwd: repoRoot, encoding: 'utf8', timeout: 50_000 }
    );

    return { status: listing.status, output: `${listing.stdout}${listing.stderr}` };
}

async function readDeclaredNodeMajor(): Promise<string> {
    return (await readFile(path.join(repoRoot, '.nvmrc'), 'utf8')).trim();
}

async function readNodeInstalls(): Promise<string[]> {
    const entries = await readdir(path.join(repoRoot, githubAutomationRoot), { recursive: true });
    const installs: string[] = [];

    for (const entry of entries.filter((name) => /\.ya?ml$/u.test(name)).sort()) {
        const relativePath = path.join(githubAutomationRoot, entry);
        const document = load(await readFile(path.join(repoRoot, relativePath), 'utf8')) as AutomationDocument;
        const stepOwners = [...Object.values(document.jobs ?? {}), document.runs ?? {}];

        for (const step of stepOwners.flatMap((owner) => owner.steps ?? [])) {
            if (step.uses?.startsWith('actions/setup-node@')) {
                installs.push(`${relativePath} installs Node ${String(step.with?.['node-version'])}`);
            }
        }
    }

    return installs;
}

describe('Node version declaration', () => {
    it('declares one Node major in .nvmrc', async () => {
        expect(await readDeclaredNodeMajor()).toMatch(/^\d+$/u);
    });

    it('gives npm the declared major as the minimum engine', async () => {
        const rootPackage = JSON.parse(
            await readFile(path.join(repoRoot, 'package.json'), 'utf8')
        ) as RootPackage;

        expect(rootPackage.engines).toEqual({ node: `>=${await readDeclaredNodeMajor()}` });
    });

    // A step states its version in its own text instead of reading `.nvmrc`: a pull request's gate
    // takes its workflow from the merge with the base branch but checks out the head commit, which
    // may predate `.nvmrc`.
    it('installs the declared major in every step that sets up Node', async () => {
        const declaredMajor = await readDeclaredNodeMajor();
        const installs = await readNodeInstalls();

        expect(installs.length).toBeGreaterThan(0);
        expect(installs.filter((install) => !install.endsWith(` installs Node ${declaredMajor}`))).toEqual([]);
    });

    it.each(polyfillingConfigs)(
        'stops Vitest under %s before any test, naming the required and the running version',
        async (config) => {
            const declaredMajor = Number(await readDeclaredNodeMajor());
            const listing = listTestsAsNode(declaredMajor - 1, config);

            expect(listing.output).toContain(
                `This repository needs Node >=${declaredMajor} (.nvmrc), running v${declaredMajor - 1}.9.0`
            );
            expect(listing.output).not.toContain('Node version declaration >');
            expect(listing.status).not.toBe(0);
        },
        60_000
    );

    it.each(polyfillingConfigs)('lets Vitest start under %s on a later major than the declared one', async (config) => {
        const listing = listTestsAsNode(Number(await readDeclaredNodeMajor()) + 2, config);

        expect(listing.output).toContain('Node version declaration >');
        expect(listing.status).toBe(0);
    }, 60_000);
});
