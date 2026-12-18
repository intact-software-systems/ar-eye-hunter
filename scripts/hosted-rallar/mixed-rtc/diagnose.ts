import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { computeMixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeMixedRtcDiagnosis } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-diagnosis.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { computeFleetNegotiation } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/negotiation/compute-fleet-negotiation.ts';
import { decodeCloudflareCollection } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-cloudflare-collection.ts';
import { decodeFleetReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/decode-fleet-receipts.ts';
import { Either } from '../../../packages/shared/resilience/Either.ts';

import { readMixedRtcRows } from './read-mixed-rtc-rows.ts';

try {
    const diagnosis = await diagnose(process.argv.slice(2));
    if (diagnosis.right) {
        console.log(JSON.stringify(diagnosis.right));
    }
    else {
        console.error(diagnosis.left);
        process.exitCode = 2;
    }
}
catch {
    console.error('Could not read RTC evidence');
    process.exitCode = 2;
}

async function diagnose(args: string[]) {
    const [mode, ...inputs] = args;
    if (mode === '--cloudflare' || mode === '--negotiation') {
        const [runId, github, cloudflare, path, eventsPath] = inputs;
        const fleet = computeMixedFleet(github, cloudflare);
        if (!fleet || !path || validateMixedRtcRunId(runId).length) {
            return Either.ofLeft('Invalid fleet settings');
        }
        if (mode === '--cloudflare' && inputs.length === 4) {
            return decodeCloudflareCollection(runId, fleet.roster, await readArtifact(path));
        }
        if (mode === '--negotiation' && inputs.length === 5 && eventsPath) {
            const rows = await readMixedRtcRows(new Response(await openAsBlob(path)), 'results');
            const events = await readMixedRtcRows(new Response(await openAsBlob(eventsPath)), 'events');
            const report = computeFleetNegotiation({ runId, roster: fleet.roster, rows, events });
            return report.observed ? Either.ofRight(report) : Either.ofLeft('No scoped RTC negotiation evidence');
        }
    }
    if (mode === '--receipts' && inputs.length === 1 && inputs[0]) {
        return decodeFleetReceipts(await readArtifact(inputs[0]));
    }
    if (args.length === 1 && mode && !mode.startsWith('--')) {
        return computeMixedRtcDiagnosis(await readArtifact(mode));
    }
    console.error(
        'Usage: diagnose.ts <recipe-console-export.json> | --receipts <receipts.json> | --cloudflare <run-id> <github> <cloudflare> <artifact> | --negotiation <run-id> <github> <cloudflare> <results.jsonl> <events.jsonl>'
    );
    process.exit(2);
}

async function readArtifact(path: string): Promise<JsonValue> {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)));
}
