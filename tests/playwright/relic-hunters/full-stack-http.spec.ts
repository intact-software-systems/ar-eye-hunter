import { expect, test, type TestInfo } from '@playwright/test';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));

test('Relic HTTP commands preserve identity, replay, round progression and room lifecycle', async ({}, testInfo) => {
    await runRelicRecipe('relic-game-idempotency.json', testInfo);
});

test('a room guest uses the Relic HTTP commands of its own room only', async ({}, testInfo) => {
    await runRelicRecipe('relic-guest-play.json', testInfo);
});

/** The full-stack config owns the actual API lifecycle; this runs a reusable black-box contract against it. */
async function runRelicRecipe(recipe: string, testInfo: TestInfo): Promise<void> {
    test.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the real embedded Relic server on port 8090.');
    const artifacts = testInfo.outputPath('relic-http-recipe');
    await promisify(execFile)('bun', [
        'run',
        'packages/shared-test/black-box-runner/scenario-black-box.ts',
        '-c',
        `apps/relic-hunter-server-v1/test/recipes/${recipe}`,
        '--artifact-dir',
        artifacts
    ], {
        cwd: repositoryRoot,
        env: {
            ...process.env,
            RALLAR_API_BASE_URL: 'http://127.0.0.1:8090',
            RALLAR_BB_RUN_ID: randomUUID(),
            RALLAR_BB_GUEST_SECRET: randomBytes(32).toString('hex')
        },
        maxBuffer: 2 * 1024 * 1024
    });
    const reportPath = `${artifacts}/report.json`;
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    await testInfo.attach('Relic HTTP black-box report', { path: reportPath, contentType: 'application/json' });
    expect(report.summary.failure).toBe(0);
    expect(report.summary.postRunAssertions.failure).toBe(0);
}
