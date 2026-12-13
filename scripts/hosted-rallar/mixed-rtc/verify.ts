import { openAsBlob, readFileSync } from 'node:fs';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { computeFleetReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeMixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedRtcReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { readFleetEvents } from './read-fleet-events.ts';

const [runId, ...args] = process.argv.slice(2);
if (!runId || validateMixedRtcRunId(runId).length) {
    usage();
}

try {
    if (args[0] === '--fleet') {
        const [, github, cloudflare, resultsPath, eventsPath] = args;
        const fleet = computeMixedFleet(github, cloudflare);
        if (args.length !== 5 || !fleet || fleet.total === 2 || !resultsPath || !eventsPath) {
            usage();
        }
        const rows = readRows(resultsPath);
        const events = await readFleetEvents(new Response(await openAsBlob(eventsPath)), runId);
        const report = computeFleetReceipts({ runId, roster: fleet.roster, rows, events });
        console.log(JSON.stringify(report));
        process.exitCode = report.passed ? 0 : 1;
    }
    else {
        const [resultsPath, samplesPath] = args;
        if (!resultsPath || args.length > 2) {
            usage();
        }
        const rows = readRows(resultsPath);
        const samples = samplesPath ? readRows(samplesPath) : [];
        const report = computeMixedRtcReceipts(runId, rows, samples);
        console.log(JSON.stringify(report));
        process.exitCode = report.passed ? 0 : 1;
    }
}
catch {
    console.error('Could not read RTC evidence as JSON lines');
    process.exitCode = 2;
}

function usage(): never {
    console.error(
        'Usage: verify.ts <run-id> <results.jsonl> [selected-pairs.jsonl] or verify.ts <run-id> --fleet <github> <cloudflare> <results.jsonl> <events.jsonl>'
    );
    process.exit(2);
}

function readRows(path: string): readonly JsonValue[] {
    return readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
}
