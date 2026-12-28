import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { computeBuildAffectingTreeDigest } from '../../../../scripts/validation-evidence/build-affecting-tree.mjs';

const fixtureRoots: string[] = [];

afterEach(() => {
    for (const fixtureRoot of fixtureRoots.splice(0)) {
        rmSync(fixtureRoot, { recursive: true, force: true });
    }
});

describe('build-affecting tree', () => {
    it.each([
        ['ordinary documentation', 'docs/guide.md'],
        ['documentation that only the documentation lane reads', 'docs/rallar-api-reference.md'],
        ['application documentation', 'apps/example/README.md'],
        ['package documentation', 'packages/example/docs/architecture.md'],
        ['historical plan documentation', 'plans/example-plan.md'],
        [
            'RTC performance observation archive',
            'performance-observations/rtc-b05/2026/08/27/20260827T010203Z-123456789abc-e2-browser-gh42-a1.zip'
        ],
        ['RTC performance observation index', 'performance-observations/rtc-b05/index.jsonl'],
        [
            'RTC-B06 performance observation archive',
            'performance-observations/rtc-b06/2026/08/30/20260830T100000Z-123456789abc-e3-memory-gh42-a1.zip'
        ],
        ['RTC-B06 performance observation index', 'performance-observations/rtc-b06/index.jsonl']
    ])('ignores changed %s', (_name, changedPath) => {
        const fixture = createGitFixture();
        const before = computeBuildAffectingTreeDigest({ repoRoot: fixture, headSha: 'HEAD' });
        commit(fixture, `change ${changedPath}`, { [changedPath]: `changed ${changedPath}\n` });

        const after = computeBuildAffectingTreeDigest({ repoRoot: fixture, headSha: 'HEAD' });

        expect(after).toBe(before);
    });

    it.each([
        ['production code', 'apps/example/main.ts'],
        ['tests', 'packages/tests/example/main.test.ts'],
        ['workflows', '.github/workflows/ci.yml'],
        ['custom actions', '.github/actions/example/action.yml'],
        ['agent contracts', 'AGENTS.md'],
        ['package metadata', 'package.json'],
        ['lockfiles', 'package-lock.json'],
        ['the declared Node version', '.nvmrc'],
        ['3D assets', 'assets/3d/example/asset.json'],
        ['playground scripts', 'playground/example/tool.mjs'],
        ['a file of a kind no rule names', 'new-folder/settings.toml'],
        ['TypeScript configuration', 'tsconfig.json'],
        ['Docker Compose configuration', 'docker-compose.yml'],
        ['root build scripts', 'no-js-files-outside-dist.sh'],
        ['test-consumed package documentation', 'packages/shared-test/rallar-bb-test/docs/schema-compatibility-guide.md'],
        ['test-consumed pull request template', '.github/PULL_REQUEST_TEMPLATE.md']
    ])('changes for changed %s', (_name, changedPath) => {
        const fixture = createGitFixture();
        const before = computeBuildAffectingTreeDigest({ repoRoot: fixture, headSha: 'HEAD' });
        commit(fixture, `change ${changedPath}`, { [changedPath]: `changed ${changedPath}\n` });

        const after = computeBuildAffectingTreeDigest({ repoRoot: fixture, headSha: 'HEAD' });

        expect(after).not.toBe(before);
    });

    it('digests a tree whose listing exceeds the default 1 MiB child-process buffer', () => {
        const fixture = createGitFixture();
        const nestedDirectory = ['a', 'b', 'c'].map((letter) => letter.repeat(200)).join('/');
        const files = Object.fromEntries(
            Array.from({ length: 1_300 }, (_unused, index) => [
                `apps/large/${nestedDirectory}/${index}-${'d'.repeat(200)}.ts`,
                `export const value = ${index};\n`
            ])
        );
        commit(fixture, 'large tree', files);
        const listing = execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], {
            cwd: fixture,
            maxBuffer: 64 * 1024 * 1024
        });
        expect(listing.length).toBeGreaterThan(1024 * 1024);

        const digest = computeBuildAffectingTreeDigest({ repoRoot: fixture, headSha: 'HEAD' });

        expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    });
});

function createGitFixture(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'build-affecting-tree-'));
    fixtureRoots.push(root);
    runGit(root, ['init', '--initial-branch=main', '--quiet']);
    runGit(root, ['config', 'user.name', 'Build Tree Test']);
    runGit(root, ['config', 'user.email', 'build-tree@example.invalid']);
    commit(root, 'base', {
        'apps/example/main.ts': 'export const value = 1;\n',
        'packages/tests/example/main.test.ts': 'export {};\n',
        '.github/workflows/ci.yml': 'name: CI\n',
        'package.json': '{"name":"fixture"}\n',
        'package-lock.json': '{"lockfileVersion":3}\n',
        'plans/example-plan.md': '# Historical plan\n',
        'docs/guide.md': 'original prose\n'
    });
    return root;
}

function commit(root: string, message: string, files: Readonly<Record<string, string>>): void {
    for (const [repositoryPath, source] of Object.entries(files)) {
        const filePath = path.join(root, repositoryPath);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, source);
    }
    runGit(root, ['add', '.']);
    runGit(root, ['commit', '--quiet', '-m', message]);
}

function runGit(root: string, arguments_: readonly string[]): string {
    return execFileSync('git', arguments_, { cwd: root, encoding: 'utf8' });
}
