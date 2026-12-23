import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface RootPackage {
    readonly engines: { readonly node: string; };
}

const repoRoot = path.resolve(__dirname, '../../..');
const githubAutomationRoot = '.github';
const nodeVersionPin = /^\s*node-version:\s*(.+?)\s*$/gmu;

async function readDeclaredNodeMajor(): Promise<string> {
    return (await readFile(path.join(repoRoot, '.nvmrc'), 'utf8')).trim();
}

async function readNodeVersionPins(): Promise<string[]> {
    const entries = await readdir(path.join(repoRoot, githubAutomationRoot), { recursive: true });
    const pins: string[] = [];

    for (const entry of entries.filter((name) => /\.ya?ml$/u.test(name)).sort()) {
        const relativePath = path.join(githubAutomationRoot, entry);
        const source = await readFile(path.join(repoRoot, relativePath), 'utf8');

        for (const match of source.matchAll(nodeVersionPin)) {
            const line = source.slice(0, match.index).split('\n').length;
            pins.push(`${relativePath}:${line} installs Node ${match[1]}`);
        }
    }

    return pins;
}

describe('Node version declaration', () => {
    it('declares one Node major in .nvmrc', async () => {
        expect(await readDeclaredNodeMajor()).toMatch(/^\d+$/u);
    });

    it('gives npm the declared major as the minimum engine', async () => {
        const rootPackage = JSON.parse(
            await readFile(path.join(repoRoot, 'package.json'), 'utf8')
        ) as RootPackage;

        expect(rootPackage.engines.node).toBe(`>=${await readDeclaredNodeMajor()}`);
    });

    // A workflow step reads its version from its own text, not from the checkout: a pull request's
    // gate runs the base branch's workflow against the head commit, which may predate `.nvmrc`.
    it('installs the declared major in every workflow and action', async () => {
        const declaredMajor = await readDeclaredNodeMajor();
        const pins = await readNodeVersionPins();

        expect(pins.length).toBeGreaterThan(0);
        expect(pins.filter((pin) => !pin.endsWith(` installs Node ${declaredMajor}`))).toEqual([]);
    });
});
