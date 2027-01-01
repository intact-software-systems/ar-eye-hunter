import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { JsonComparisonObject } from '../../../../packages/shared-test/json-compare/compare-json-values.ts';
import {
    computeGithubShardCount,
    computeMixedFleet
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { isJsonObject } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { validateMixedRtcRunId } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { computeGithubShardReport } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-github-shard-report.ts';
import { jsonEquals } from '../../../../packages/shared/repository/state-utils.ts';

const [runId, root, github, total] = process.argv.slice(2);
const fleet = computeMixedFleet(github, String(Number(total) - Number(github)));
if (!fleet || fleet.total <= 30 || validateMixedRtcRunId(runId).length || !root || process.argv.length !== 6) {
    console.error('Expected a sharded run ID, root directory, GitHub count and total.');
    process.exit(2);
}

const directory = join(root, runId);
await mkdir(directory, { mode: 0o700 });
const shards = [];
for (let index = 1; index <= computeGithubShardCount(fleet.roster.github.length); index++) {
    const path = directory + '-shard-' + index;
    shards.push({ outcome: await readReport(path, 'outcome'), ice: await readReport(path, 'ice') });
}
const { githubPlacement, failedShards, cleanup, ice } = computeGithubShardReport(runId, fleet.roster, shards);
const receipts = await readReport(directory + '-shard-1', 'receipts');
const primary = shards[0];
const consistent = receipts?.runId === runId && primary.ice?.runId === runId &&
    jsonEquals(receipts.observations, primary.ice.observations) && jsonEquals(receipts.routes, primary.ice.routes) &&
    jsonEquals(receipts.coverage, primary.ice.coverage);
const passed = failedShards.length === 0 && consistent && receipts.passed === true;
const stage = passed ? 'complete' : primary.outcome?.stage === 'complete' ? 'evidence' : primary.outcome?.stage;
const outcome = { ...primary.outcome, runId, stage, cleanup, failedShards, githubPlacement };
await writeFile(join(directory, 'outcome.json'), JSON.stringify(outcome), { flag: 'wx' });
await writeFile(join(directory, 'ice.json'), JSON.stringify(ice), { flag: 'wx' });
if (consistent) {
    await writeFile(join(directory, 'receipts.json'), JSON.stringify({ ...receipts, ...ice }), { flag: 'wx' });
}
console.log(JSON.stringify({ passed, failedShards, cleanup, measured: ice.coverage.measured }));
process.exitCode = passed ? 0 : 1;

async function readReport(directory: string, name: string): Promise<JsonComparisonObject | undefined> {
    try {
        const report = JSON.parse(await readFile(join(directory, name + '.json'), 'utf8'));
        return isJsonObject(report) ? report : undefined;
    }
    catch {
        return undefined;
    }
}
