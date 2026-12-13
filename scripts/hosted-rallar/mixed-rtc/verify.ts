import { openAsBlob } from 'node:fs';

import { computeFleetReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeMixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedRtcReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { readFleetEvents } from './read-fleet-events.ts';
import { readMixedRtcRows } from './read-mixed-rtc-rows.ts';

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
        const rows = await readMixedRtcRows(new Response(await openAsBlob(resultsPath)), 'results');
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
        const rows = await readMixedRtcRows(new Response(await openAsBlob(resultsPath)), 'results');
        const samples = samplesPath
            ? await readMixedRtcRows(new Response(await openAsBlob(samplesPath)), 'samples')
            : [];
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
