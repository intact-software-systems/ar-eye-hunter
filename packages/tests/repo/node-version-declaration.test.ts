import { load } from 'js-yaml';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface RootPackage {
    readonly engines?: Readonly<Record<string, string>>;
}

interface AutomationStep {
    readonly uses?: string;
    readonly with?: Readonly<Record<string, unknown>>;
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
});
