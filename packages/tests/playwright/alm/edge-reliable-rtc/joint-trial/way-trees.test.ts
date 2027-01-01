import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { JointTrialWay } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/to-joint-trial-runs.ts';
import {
    openWayCheckout,
    proveWayCheckout,
    toWayCheckoutName,
    type WayTreeRules
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/way-trees.ts';

const FETCHED_MAIN = 'refs/remotes/origin/main';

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

async function open(way: JointTrialWay, readsOldestFirst = false): Promise<string> {
    const checkout = join(directory, toWayCheckoutName(way, readsOldestFirst));
    await openWayCheckout({ repository, checkout, commit: harnessCommit, way, readsOldestFirst, rules });
    return checkout;
}

async function prove(checkout: string, way: JointTrialWay, readsOldestFirst = false) {
    return await proveWayCheckout({ checkout, commit: harnessCommit, way, readsOldestFirst, rules });
}

/** What `origin/main` is at from then on. */
function commitLaterMain(): string {
    git('checkout', '-q', '--detach', rules.mainCommit);
    write(repository, 'packages/shared/later.ts', 'later main\n');
    const laterMain = commit();
    git('update-ref', FETCHED_MAIN, laterMain);
    return laterMain;
}

/** A patch from what is committed to `text` in the file, which then is as `text`. */
function patch(path: string, text: string): string {
    write(repository, path, text);
    return `${git('diff')}\n`;
}

beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'way-trees-'));
    repository = join(directory, 'repository');
    mkdirSync(repository);
    git('init', '-q');
    write(repository, 'packages/shared/rule.ts', 'main\n');
    write(repository, 'packages/shared/store.ts', 'by key\n');
    write(repository, 'packages/tests/shared/rule.test.ts', 'main\n');
    const mainCommit = commit();
    git('update-ref', FETCHED_MAIN, mainCommit);
    write(repository, 'packages/shared/edge.ts', 'edge\n');
    const edgeCommit = commit();
    git('reset', '-q', '--hard', mainCommit);
    const bundling = patch('packages/shared/rule.ts', 'bundled\n');
    git('commit', '-qam', 'bundled');
    const step = patch('packages/shared/rule.ts', 'bundled with the step\n');
    git('reset', '-q', '--hard', mainCommit);
    const order = patch('packages/shared/store.ts', 'oldest first\n');
    write(repository, 'packages/shared/rule.ts', 'the branch\'s own\n');
    write(repository, 'tests/harness.ts', 'harness\n');
    write(repository, 'plans/o.patch', bundling);
    write(repository, 'plans/step.patch', step);
    write(repository, 'plans/order.patch', order);
    harnessCommit = commit();
    rules = {
        mainCommit,
        edgeCommit,
        productPaths: ['packages/shared', 'packages/tests/shared', 'apps'],
        patchPathsByWay: { OPlus: ['plans/o.patch', 'plans/step.patch'] },
        oldestFirstPatchPath: 'plans/order.patch'
    };
});

afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
});

describe('the checkouts of the ways', () => {
    const read = (checkout: string, path: string) => readFileSync(join(checkout, path), 'utf8');

    it('have the product of main, with the patches of the way one on the other, or that of Edge, and one harness', async () => {
        const checkouts = [await open('T'), await open('OPlus'), await open('Edge')];

        expect(checkouts.map((checkout) => read(checkout, 'packages/shared/rule.ts')))
            .toEqual(['main\n', 'bundled with the step\n', 'main\n']);
        expect(checkouts.map((checkout) => existsSync(join(checkout, 'packages/shared/edge.ts')))).toEqual([false, false, true]);
        expect(checkouts.map((checkout) => read(checkout, 'tests/harness.ts'))).toEqual(['harness\n', 'harness\n', 'harness\n']);
    });

    it('are proven with their commit and the hash of their product, which no two share', async () => {
        const origins = [];
        for (const way of ['T', 'OPlus', 'Edge'] as const) {
            origins.push((await prove(await open(way), way)).right!);
        }

        expect(origins.map(({ way, checkout, commit }) => [way, checkout, commit]))
            .toEqual(['T', 'OPlus', 'Edge'].map((way) => [way, way, harnessCommit]));
        expect(new Set(origins.map(({ productHash }) => productHash)).size).toBe(3);
    });

    it('have another store beside the same way where the server reads the oldest first, and are not taken for each other', async () => {
        const [asShipped, oldestFirst] = [await open('Edge'), await open('Edge', true)];

        expect([asShipped, oldestFirst].map((checkout) => read(checkout, 'packages/shared/store.ts'))).toEqual(['by key\n', 'oldest first\n']);
        expect((await prove(oldestFirst, 'Edge', true)).right).toMatchObject({ way: 'Edge', checkout: 'Edge-oldest-first' });
        expect((await prove(oldestFirst, 'Edge')).left).toBe('M\tpackages/shared/store.ts');
        expect((await prove(asShipped, 'Edge', true)).left).toBe('M\tpackages/shared/store.ts');
    });

    it('are refused as another way, and with a changed, a new or a deleted file', async () => {
        const checkout = await open('T');
        const findDifference = async (way: JointTrialWay) => (await prove(checkout, way)).left;

        expect(await findDifference('OPlus')).toBe('M\tpackages/shared/rule.ts');
        write(checkout, 'packages/shared/rule.ts', 'changed\n');
        expect(await findDifference('T')).toBe('M\tpackages/shared/rule.ts');
        write(checkout, 'packages/shared/rule.ts', 'main\n');
        write(checkout, 'apps/new.ts', 'new\n');
        expect(await findDifference('T')).toBe('A\tapps/new.ts');
        rmSync(join(checkout, 'apps'), { recursive: true });
        rmSync(join(checkout, 'tests/harness.ts'));
        expect(await findDifference('T')).toBe('D\ttests/harness.ts');
    });

    it('are not opened when Edge merged a later main than the one the other ways stand on', async () => {
        const laterMain = commitLaterMain();
        git('checkout', '-q', '--detach', rules.edgeCommit);
        git('merge', '-q', '--no-edit', laterMain);
        rules = { ...rules, edgeCommit: git('rev-parse', 'HEAD') };

        await expect(open('T')).rejects.toThrow(`Edge stands on ${laterMain} and the other ways on ${rules.mainCommit}`);
    });

    it('are not opened when the other ways stand on a later main than Edge', async () => {
        const { mainCommit } = rules;
        rules = { ...rules, mainCommit: commitLaterMain() };

        await expect(open('T')).rejects.toThrow(`Edge stands on ${mainCommit} and the other ways on ${rules.mainCommit}`);
    });

    it('are opened while main goes on, and not without a fetched main', async () => {
        commitLaterMain();
        expect((await prove(await open('Edge'), 'Edge')).right).toBeDefined();

        git('update-ref', '-d', FETCHED_MAIN);
        await expect(open('T')).rejects.toThrow('git fetch origin main');
    });

    it('are refused at another commit', async () => {
        const checkout = await open('T');
        const opened = harnessCommit;
        write(repository, 'plans/later.md', 'later\n');
        harnessCommit = commit();

        expect((await prove(checkout, 'T')).left).toBe(`it is at ${opened} and not at ${harnessCommit}`);
    });
});
