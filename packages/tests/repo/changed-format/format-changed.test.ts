import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createFormatFixture, repoRoot, runGit, writeFixtureFiles } from './changed-format-fixture.ts';

const unformatted = 'export const answer = "yes"\n';
const formatted = 'export const answer = \'yes\';\n';
const fixtureRoots: string[] = [];

afterEach(() => {
    for (const root of fixtureRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('npm run format:changed', () => {
    it('formats every changed file dprint owns and leaves excluded, untouched and deleted files alone', () => {
        const root = createFormatFixture({
            'src/untouched.ts': unformatted,
            'src/changed.ts': formatted,
            'src/deleted.ts': formatted
        });
        fixtureRoots.push(root);
        runGit(root, ['rm', '--quiet', 'src/deleted.ts']);
        writeFixtureFiles(root, {
            'src/changed.ts': unformatted,
            'src/new-proof.mts': unformatted,
            'src/new-build.mjs': unformatted,
            'src/[id].ts': unformatted,
            'governance/generated.ts': unformatted,
            'notes.txt': unformatted
        });

        const result = spawnSync('node', [path.join(repoRoot, 'scripts/format-changed.mjs')], { cwd: root, encoding: 'utf8' });

        expect(result.stderr).not.toContain('Error');
        expect(result.status).toBe(0);
        const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
        expect(['src/changed.ts', 'src/new-proof.mts', 'src/new-build.mjs', 'src/[id].ts'].map(read)).toEqual(Array(4).fill(formatted));
        expect(['src/untouched.ts', 'governance/generated.ts', 'notes.txt'].map(read)).toEqual(Array(3).fill(unformatted));
    });
}, 60_000);
