import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { JointTrialWay } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/to-joint-trial-runs.ts';
import {
    openWayCheckout,
    proveWayCheckout,
    type WayTreeRules
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/way-trees.ts';

const NEW_IMPORT = `import { rule } from '@shared/new/rule.ts';\n`;
const MAIN_IMPORT = `import { rule } from '@shared/rule.ts';\n`;

let directory: string;
let repository: string;
let rules: WayTreeRules;
let harnessCommit: string;

function git(...options: readonly string[]): string {
    return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...options], {
        cwd: repository,
        encoding: 'utf8'
    }).trim();
}

function write(root: string, path: string, text: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
}

function commit(): string {
    git('add', '-A');
    git('commit', '-qm', 'one step');
    return git('rev-parse', 'HEAD');
}

async function open(way: JointTrialWay): Promise<string> {
    const checkout = join(directory, way);
    await openWayCheckout({ repository, checkout, commit: harnessCommit, way, rules });
    return checkout;
}

beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'way-trees-'));
    repository = join(directory, 'repository');
    mkdirSync(repository);
    git('init', '-q');
    write(repository, 'packages/shared/rule.ts', 'main\n');
    write(repository, 'packages/shared/kept.ts', 'main\n');
    const mainCommit = commit();
    rmSync(join(repository, 'packages/shared/rule.ts'));
    write(repository, 'packages/shared/new/rule.ts', 'branch\n');
    write(repository, 'tests/harness.ts', NEW_IMPORT);
    commit();
    write(repository, 'packages/shared/kept.ts', 'bundled\n');
    const patch = `${git('diff')}\n`;
    write(repository, 'packages/shared/kept.ts', 'bundled and narrow\n');
    const narrowPatch = `${git('diff')}\n`;
    write(repository, 'packages/shared/kept.ts', 'bundled\n');
    git('commit', '-qam', 'bundled');
    write(repository, 'packages/shared/kept.ts', 'bundled with the step\n');
    const stepPatch = `${git('diff')}\n`;
    git('reset', '-q', '--hard', 'HEAD~1');
    write(repository, 'plans/o.patch', patch);
    write(repository, 'plans/m.patch', narrowPatch);
    write(repository, 'plans/step.patch', stepPatch);
    harnessCommit = commit();
    rules = {
        mainCommit,
        productPaths: ['packages/shared', 'apps'],
        patchPathsByWay: {
            O: ['plans/o.patch'],
            OPlus: ['plans/o.patch', 'plans/step.patch'],
            M: ['plans/m.patch'],
            M2: ['plans/m.patch']
        },
        importOnMain: { path: 'tests/harness.ts', branch: '@shared/new/rule.ts', main: '@shared/rule.ts' }
    };
});

afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
});

describe('the checkouts of the ways', () => {
    it('gives T the product of main and the one import it needs, O the patch, and F and EB the branch', async () => {
        const read = (checkout: string, path: string) => execFileSync('cat', [join(checkout, path)], { encoding: 'utf8' });
        const [today, bundled, early, ends] = [await open('T'), await open('O'), await open('F'), await open('EB')];

        expect(read(today, 'packages/shared/rule.ts')).toBe('main\n');
        expect(() => read(today, 'packages/shared/new/rule.ts')).toThrow();
        expect(read(today, 'tests/harness.ts')).toBe(MAIN_IMPORT);
        expect([bundled, early, ends].map((checkout) => read(checkout, 'packages/shared/kept.ts')))
            .toEqual(['bundled\n', 'main\n', 'main\n']);
        expect(read(ends, 'tests/harness.ts')).toBe(NEW_IMPORT);
    });

    it('proves each with its commit and the hash of its product, which only F and EB share', async () => {
        const origins = [];
        for (const way of ['T', 'O', 'F', 'EB'] as const) {
            const proof = await proveWayCheckout({ checkout: await open(way), commit: harnessCommit, way, rules });
            origins.push(proof.right!);
        }

        expect(origins.map(({ way, commit }) => [way, commit])).toEqual(
            ['T', 'O', 'F', 'EB'].map((way) => [way, harnessCommit])
        );
        const hashes = origins.map(({ productHash }) => productHash);
        expect(new Set(hashes).size).toBe(3);
        expect(hashes[2]).toBe(hashes[3]);
    });

    it('gives M and M2 one product, which is not that of O', async () => {
        const hashes = [];
        for (const way of ['O', 'M', 'M2'] as const) {
            const proof = await proveWayCheckout({ checkout: await open(way), commit: harnessCommit, way, rules });
            hashes.push(proof.right!.productHash);
        }

        expect(hashes[1]).toBe(hashes[2]);
        expect(hashes[1]).not.toBe(hashes[0]);
    });

    it('lays the patches of a way one on the other, in their order', async () => {
        const checkout = await open('OPlus');

        expect(execFileSync('cat', [join(checkout, 'packages/shared/kept.ts')], { encoding: 'utf8' })).toBe('bundled with the step\n');
        expect((await proveWayCheckout({ checkout, commit: harnessCommit, way: 'OPlus', rules })).right).toBeDefined();
        expect((await proveWayCheckout({ checkout, commit: harnessCommit, way: 'O', rules })).left).toBe('M\tpackages/shared/kept.ts');
    });

    it('refuses T in the place of O, and a changed, a new and a deleted file', async () => {
        const checkout = await open('T');
        const prove = async (way: JointTrialWay) => (await proveWayCheckout({ checkout, commit: harnessCommit, way, rules })).left;

        expect(await prove('O')).toContain('packages/shared/kept.ts');
        write(checkout, 'packages/shared/kept.ts', 'changed\n');
        expect(await prove('T')).toBe('M\tpackages/shared/kept.ts');
        write(checkout, 'packages/shared/kept.ts', 'main\n');
        write(checkout, 'apps/new.ts', 'new\n');
        expect(await prove('T')).toBe('A\tapps/new.ts');
        rmSync(join(checkout, 'apps'), { recursive: true });
        rmSync(join(checkout, 'tests/harness.ts'));
        expect(await prove('T')).toBe('D\ttests/harness.ts');
    });

    it('refuses a checkout of another commit', async () => {
        const checkout = await open('F');
        write(repository, 'plans/later.md', 'later\n');
        const laterCommit = commit();

        expect((await proveWayCheckout({ checkout, commit: laterCommit, way: 'F', rules })).left)
            .toBe(`it is at ${harnessCommit} and not at ${laterCommit}`);
    });
});
