import { readFileSync } from 'node:fs';
import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { computeMixedRtcReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

const [runId, resultsPath, samplesPath] = process.argv.slice(2);
if (!resultsPath || process.argv.length > 5 || validateMixedRtcRunId(runId).length) {
    console.error('Usage: verify.ts <run-id> <results.jsonl> [selected-pairs.jsonl]');
    process.exit(2);
}

try {
    const rows = readRows(resultsPath);
    const samples = samplesPath ? readRows(samplesPath) : [];
    const report = computeMixedRtcReceipts(runId, rows, samples);
    console.log(JSON.stringify(report));
    process.exitCode = report.passed ? 0 : 1;
}
catch {
    console.error('Could not read RTC evidence as JSON lines');
    process.exitCode = 2;
}

function readRows(path: string): readonly JsonValue[] {
    return readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
}
