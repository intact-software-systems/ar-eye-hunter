import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
    STORED_ROW_SHAPE_REGISTRY_PATH,
    type StoredRowShapeReview
} from '../../../../scripts/stored-row-shape-check/stored-row-shape-registry.ts';
import {
    PR_1195_BASE,
    PR_1195_HEAD,
    SCHEMA_ID_AFTER,
    SCHEMA_ID_BEFORE,
    SLOT_DECODER,
    SLOT_PATH,
    VERSION_PATH
} from './stored-row-shape-fixtures.ts';

const repoRoot = process.cwd();
const commandPath = path.join(repoRoot, 'scripts/stored-row-shape-check/check-stored-row-shapes.ts');
const registryText = readFileSync(path.join(repoRoot, STORED_ROW_SHAPE_REGISTRY_PATH), 'utf8');
const fixtureRoots: string[] = [];

afterEach(() => {
    for (const fixtureRoot of fixtureRoots.splice(0)) {
        rmSync(fixtureRoot, { recursive: true, force: true });
    }
});

describe('the stored-row shape check command', () => {
    it('fails #1195\'s range under the same schema id, and names the review that would pass it', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const head = commit(root, { [SLOT_PATH]: PR_1195_HEAD });

        const result = runCheck(root, base, head);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`FAIL: stored-row-shape.unversioned-change: ${SLOT_DECODER}`);
        expect(result.stdout).toContain('FAIL: stored-row shapes (1 finding)');
    });

    it('passes the same range when it also changes the schema id', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const head = commit(root, { [SLOT_PATH]: PR_1195_HEAD, [VERSION_PATH]: SCHEMA_ID_AFTER });

        const result = runCheck(root, base, head);

        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(`stored-row-shape: ${SLOT_DECODER} changed shape; AL_ADMISSION_SCHEMA_ID changed`);
        expect(result.stdout).toContain('PASS: stored-row shapes');
    });

    it('passes the range with the review the failure prints, and fails that review once the decoder changes again', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const failed = runCheck(root, base, commit(root, { [SLOT_PATH]: PR_1195_HEAD }));
        const review = { ...JSON.parse(failed.stderr.slice(failed.stderr.indexOf('{'))), reason: 'Test reason.' };
        const reviewed = commit(root, { [STORED_ROW_SHAPE_REGISTRY_PATH]: toRegistry([review]) });
        const changedAgain = commit(root, { [SLOT_PATH]: PR_1195_HEAD.replace('\'untilMs\'', '\'untilMs\', \'lease\'') });

        expect(runCheck(root, base, reviewed).status).toBe(0);
        expect(runCheck(root, reviewed, changedAgain).stderr).toContain('stored-row-shape.review-stale');
    });

    it('passes a range that changes no file of a store', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const head = commit(root, { 'packages/shared/other/other.ts': 'export const other = 1;\n' });

        const result = runCheck(root, base, head);

        expect(result.status).toBe(0);
        expect(result.stdout.trim()).toBe('PASS: stored-row shapes');
    });

    it('refuses a head whose registry does not decode', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const head = commit(root, { [STORED_ROW_SHAPE_REGISTRY_PATH]: '{"stores": []}\n' });

        const result = runCheck(root, base, head);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('stored-row-shape.registry-invalid: reviews must be an array');
    });
});

function toRegistry(reviews: readonly StoredRowShapeReview[]): string {
    return `${JSON.stringify({ ...JSON.parse(registryText), reviews }, null, 2)}\n`;
}

function createRepository(files: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(path.join(tmpdir(), 'stored-row-shapes-'));
    fixtureRoots.push(root);
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'test@example.invalid']);
    git(root, ['config', 'user.name', 'Test']);
    writeFiles(root, { [STORED_ROW_SHAPE_REGISTRY_PATH]: toRegistry([]), [VERSION_PATH]: SCHEMA_ID_BEFORE, ...files });
    return root;
}

function commit(root: string, files: Readonly<Record<string, string>>): string {
    writeFiles(root, files);
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '--allow-empty', '-m', 'change']);
    return git(root, ['rev-parse', 'HEAD']).trim();
}

function writeFiles(root: string, files: Readonly<Record<string, string>>): void {
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
    }
}

function git(root: string, args: readonly string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

function runCheck(root: string, base: string, head: string) {
    return spawnSync(process.execPath, [commandPath, base, head], { cwd: root, encoding: 'utf8' });
}
