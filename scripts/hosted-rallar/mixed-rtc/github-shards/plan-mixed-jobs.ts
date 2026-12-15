import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
    computeGithubShardCount,
    computeMixedFleet,
    MIXED_GITHUB_SHARD_SIZE
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { isJsonObject } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { validateMixedRtcRunId } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

const [mode, total, local, runId, maxParallelJobs] = process.argv.slice(2);
const pair = mode === 'mixed-rtc' || mode === 'mixed-rtc-cli';
const planned = mode === 'mixed-fleet-cli' || mode === 'mixed-provision';
const github = pair ? 1 : Number(local);
const cloudflare = pair ? 1 : Number(total) - github;
const fleet = computeMixedFleet(pair ? '1' : local, String(cloudflare));
if (
    process.argv.length !== 7 || !fleet || validateMixedRtcRunId(runId).length ||
    (!pair && (mode !== 'mixed-fleet' && !planned || total !== String(fleet.total))) ||
    (fleet.total > 10 && !planned)
) {
    console.error('Invalid mixed RTC job allocation.');
    process.exit(2);
}

const count = computeGithubShardCount(github);
const matrix = spawnSync(process.execPath, [
    fileURLToPath(new URL('../../actions/plan-github-free-headless-matrix.mjs', import.meta.url)),
    '--target-agent-count=' + github,
    '--agents-per-job=' + (count === 1 ? github : MIXED_GITHUB_SHARD_SIZE),
    '--max-parallel-jobs=' + maxParallelJobs,
    '--run-id=' + runId
], { encoding: 'utf8' });
if (matrix.status !== 0) {
    console.error('Cannot allocate concurrent GitHub runners for the entire cohort.');
    process.exit(2);
}
const plan = JSON.parse(matrix.stdout);
if (
    !isJsonObject(plan) || !Array.isArray(plan.matrix) || plan.matrix.length !== count ||
    !plan.matrix.every(isJsonObject)
) {
    throw new Error('GitHub matrix does not match the requested fleet.');
}
console.log(JSON.stringify(plan.matrix.map((job) => ({ ...job, github, cloudflare }))));
