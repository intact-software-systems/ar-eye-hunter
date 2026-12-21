import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

    it('compares the head with its merge base, so a base branch that moved after the fork charges the head nothing', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const fork = commit(root, {});
        git(root, ['checkout', '-q', '-b', 'feature', fork]);
        const head = commit(root, { 'packages/shared/other/other.ts': 'export const other = 1;\n' });
        git(root, ['checkout', '-q', 'main']);
        const movedBase = commit(root, { [SLOT_PATH]: PR_1195_HEAD });

        const result = runCheck(root, movedBase, head);

        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        expect(result.stdout.trim()).toBe('PASS: stored-row shapes');
    });

    it('fails a range whose store file Git cannot read, rather than reading it as absent', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const head = commit(root, { [SLOT_PATH]: PR_1195_HEAD });
        const blob = git(root, ['rev-parse', `${head}:${SLOT_PATH}`]).trim();
        rmSync(path.join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));

        const result = runCheck(root, base, head);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`FAIL: stored-row-shape.read-failed: ${head}:${SLOT_PATH}`);
    });

    it('fails a head whose version constant was renamed, or whose version file was deleted', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const renamed = commit(root, { [VERSION_PATH]: SCHEMA_ID_BEFORE.replace('SCHEMA_ID', 'SCHEMA_REF') });
        rmSync(path.join(root, VERSION_PATH));
        const deleted = commit(root, {});

        for (const head of [renamed, deleted]) {
            const result = runCheck(root, base, head);

            expect(result.status).toBe(1);
            expect(result.stderr).toContain(`FAIL: stored-row-shape.version-missing: AL_ADMISSION_SCHEMA_ID`);
        }
    });

    it('refuses a head whose registry is not JSON, as a finding', () => {
        const root = createRepository({ [SLOT_PATH]: PR_1195_BASE });
        const base = commit(root, {});
        const head = commit(root, { [STORED_ROW_SHAPE_REGISTRY_PATH]: '{"stores": [\n' });

        const result = runCheck(root, base, head);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('FAIL: stored-row-shape.registry-invalid: the registry is not JSON');
        expect(result.stdout).toContain('FAIL: stored-row shapes (1 finding)');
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

describe('the stored-row shape check module', () => {
    it('runs nothing when imported: only the command runs the check and sets the exit status', async () => {
        const exitCode = process.exitCode;
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const module = await import('../../../../scripts/stored-row-shape-check/read-stored-row-shape-findings.ts');

        expect(typeof module.readStoredRowShapeFindings).toBe('function');
        expect(process.exitCode).toBe(exitCode);
        expect(errors).not.toHaveBeenCalled();
        expect(logs).not.toHaveBeenCalled();
        errors.mockRestore();
        logs.mockRestore();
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
