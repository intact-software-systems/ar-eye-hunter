import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import { writeDistributedRunArtifactAnalysis } from '../../../../apps/rallar-black-box/scripts/write-distributed-run-artifact-analysis.ts';
import { createDistributedRunSnapshot } from './distributed-artifact-files-fixture.ts';

const login = {
    type: 'rallar.timing',
    component: 'auth',
    operation: 'login',
    traceId: 'private-trace',
    status: 'ok',
    durationMs: 20,
    httpStatus: 200,
    atEpochMs: 42,
    details: { admissionMs: 4, sessionIssueMs: 16, password: 'private-secret', unknownMs: 500 }
};
const post = {
    ...login,
    component: 'http',
    operation: 'request',
    method: 'POST',
    path: '/api/auth/login/requests/private-request'
};

async function analyze(rows: readonly object[]) {
    const artifactDir = await mkdtemp(join(tmpdir(), 'login-analysis-'));
    onTestFinished(() => rm(artifactDir, { recursive: true, force: true }));
    const run = createDistributedRunSnapshot({
        distributedRunId: 'distributed',
        controlRunId: 'control',
        agentIds: ['a'],
        state: 'failed'
    });
    await writeFile(join(artifactDir, 'distributed-run.json'), JSON.stringify(run));
    const apiJournal = join(artifactDir, 'api.log');
    await writeFile(apiJournal, rows.map((row) => 'api: ' + JSON.stringify(row)).join('\n'));
    const options = { artifactDir, outDir: join(artifactDir, 'analysis'), generatedAtEpochMs: 100 };
    await writeDistributedRunArtifactAnalysis({ ...options, apiJournal });
    const path = join(options.outDir, 'login-timing.json');
    const report = await readFile(path, 'utf8');
    return { options, path, report };
}

it('pairs login POSTs before RTC even starts and reports only measured phase samples', async () => {
    const denied = { traceId: 'private-denied', status: 'error', httpStatus: 401, durationMs: 8 };
    const { report, options, path } = await analyze([
        post,
        { ...post, method: 'OPTIONS' },
        { ...post, path: '/api/auth/other' },
        { ...login, ...denied, details: { admissionMs: 8, sessionIssueMs: -1 } },
        login,
        { ...post, ...denied }
    ]);
    expect(report).not.toMatch(/private|password|unknownMs/);
    expect(JSON.parse(report)).toMatchObject({
        scope: 'api-journal',
        loginRecords: 2,
        httpPosts: 2,
        paired: 2,
        failed: 1,
        durationMs: { measured: 2, median: 14, p95: 20, max: 20 },
        phases: {
            admissionMs: { measured: 2, median: 6, p95: 8, max: 8 },
            sessionIssueMs: { measured: 1, median: 16, p95: 16, max: 16 },
            lookupMs: { measured: 0, median: null, p95: null, max: null }
        }
    });
    await writeDistributedRunArtifactAnalysis(options);
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('excludes ambiguous, missing and inconsistent traces from all distributions', async () => {
    const { report } = await analyze([
        post,
        login,
        login,
        { ...post, traceId: 'invalid trace' },
        { ...login, traceId: 'invalid trace' },
        { ...post, traceId: 'orphan' },
        { ...login, traceId: 'unmatched' },
        { ...post, traceId: 'mismatch' },
        { ...login, traceId: 'mismatch', durationMs: 12 }
    ]);
    expect(JSON.parse(report)).toMatchObject({
        loginRecords: 5,
        httpPosts: 4,
        paired: 0,
        duplicateTraces: 1,
        missingTraceRecords: 2,
        incompleteTraces: 2,
        inconsistentTraces: 1,
        durationMs: { measured: 0 },
        phases: { admissionMs: { measured: 0 } }
    });
});
