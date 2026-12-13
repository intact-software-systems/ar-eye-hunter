import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { computeFleetReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import { computeFleetReplay } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-replay.ts';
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
    const report = args[0] === '--fleet' ? await readFleetReport(runId, args) : await readPairReport(runId, args);
    if (report) {
        console.log(JSON.stringify(report));
        process.exitCode = report.passed ? 0 : 1;
    }
    else {
        console.error('Invalid fleet ICE evidence for this run and roster');
        process.exitCode = 2;
    }
}
catch {
    console.error('Could not read RTC evidence');
    process.exitCode = 2;
}

async function readFleetReport(runId: string, args: string[]) {
    const [, github, cloudflare, resultsPath, eventsPath, icePath] = args;
    const fleet = computeMixedFleet(github, cloudflare);
    if (args.length > 6 || !fleet || fleet.total === 2 || !resultsPath || !eventsPath || icePath === '') {
        usage();
    }

    const rows = await readMixedRtcRows(new Response(await openAsBlob(resultsPath)), 'results');
    const events = await readFleetEvents(new Response(await openAsBlob(eventsPath)), runId);
    const evidence = { runId, roster: fleet.roster, rows, events };
    if (icePath === undefined) {
        return computeFleetReceipts(evidence);
    }
    const artifact: JsonValue = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(icePath)));
    return computeFleetReplay(evidence, artifact);
}

async function readPairReport(runId: string, args: string[]) {
    const [resultsPath, samplesPath] = args;
    if (!resultsPath || args.length > 2) {
        usage();
    }
    const rows = await readMixedRtcRows(new Response(await openAsBlob(resultsPath)), 'results');
    const samples = samplesPath
        ? await readMixedRtcRows(new Response(await openAsBlob(samplesPath)), 'samples')
        : [];
    return computeMixedRtcReceipts(runId, rows, samples);
}

function usage(): never {
    console.error(
        'Usage: verify.ts <run-id> <results.jsonl> [selected-pairs.jsonl] or verify.ts <run-id> --fleet <github> <cloudflare> <results.jsonl> <events.jsonl> [ice.json]'
    );
    process.exit(2);
}
