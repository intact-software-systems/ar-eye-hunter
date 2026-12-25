import { test as base } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { toFullStackApiListenBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-api-listen-address.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { AlmLaneNetworkRelays } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import {
    createAlmSevereRunFile,
    toAlmSevereRunFileName,
    type AlmSevereRefusedRunFile,
    type AlmSevereRunBuild,
    type AlmSevereRunFile
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-run-file.ts';
import {
    computeAlmSevereStreamWindowMs,
    createAlmSevereStreamRecipes
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';
import {
    decodeAlmSevereRunParameters,
    type AlmSevereRunParameters
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-parameters.ts';
import { decodeAlmSevereRunRecord } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-record.ts';

import { readDefaultRunBuild } from './alm-severe-environment/read-run-build.ts';
import { runAlmSevereStream, toAlmSevereStreamManifest } from './alm-severe-environment/run-alm-severe-stream.ts';
import { computeDistributedRunPassedWaitMs } from './distributed-recipes/distributed-control.ts';
import { createAgentRun } from './full-stack-agent-run.ts';
import { readFullStackConfig, uniqueSuffix } from './full-stack-helpers.ts';

interface ProfileFixtures {
    /** Opens the relays before the first page; the fixture closes them after the last, a test that timed out included. */
    readonly openNetworkRelays: () => Promise<AlmLaneNetworkRelays>;
}

/** The pages open one after another, each through a sign-in, and close again. */
const PAGES_TIMEOUT_MS = 5 * 60_000;

/** Only a run that names a condition is one of the profile; no other run decodes anything or starts anything. */
const parameters = process.env.RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION === undefined ? undefined : readParameters();

/** The variables the lane's scripts start the API with to override the product's defaults, which a record must name. */
const SERVER_SETTING_NAMES = [
    'RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS',
    'RALLAR_WS_CAPACITY_LIMITS_JSON'
];
/** A decoder names every row it refuses, which can be thousands of one kind. */
const MAX_REPORTED_ISSUES = 20;

const test = base.extend<ProfileFixtures>({
    openNetworkRelays: async ({}, use) => {
        const opened: AlmLaneNetworkRelays[] = [];
        await use(async () => {
            const relays = await openRelays(requireParameters());
            opened.push(relays);
            return relays;
        });
        await Promise.all(opened.map((relays) => relays.close()));
    }
});

test('records the stream of one severe-environment run', async ({ browser, request, openNetworkRelays }, testInfo) => {
    test.skip(parameters === undefined, 'RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION names no condition');
    test.setTimeout(PAGES_TIMEOUT_MS);
    const { condition, carrier, seed, networkRelays, phaseLengths } = requireParameters();
    // Before a page opens: a run that cannot name its build is refused.
    const build = readBuild();
    const relays = await openNetworkRelays();
    const runId = `alm-severe-${condition.name}-${carrier}-seed-${seed}-${uniqueSuffix()}`;
    const run = await createAgentRun({
        browser,
        request,
        testInfo,
        runId,
        roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
        relayedPeerEndpoints: relays.getPeerEndpoints()
    });
    try {
        const room = createAlmSevereStreamRecipes({
            group: run.group,
            carrier,
            phaseLengths,
            payloadBytes: condition.payloadBytes.value
        }).fold((issues) => {
            throw new Error(`The profile's stream is no window of the workload: ${JSON.stringify(issues)}`);
        }, (created) => created);
        const manifest = toAlmSevereStreamManifest(run, room);
        test.setTimeout(2 * PAGES_TIMEOUT_MS + computeDistributedRunPassedWaitMs(manifest));
        const streamRun = await runAlmSevereStream({
            parameters: requireParameters(),
            request,
            run,
            manifest,
            relays,
            apiListenBaseUrl: toFullStackApiListenBaseUrl(readFullStackConfig().apiBaseUrl, networkRelays.apiListenPort)
        });
        await writeRunFile(createAlmSevereRunFile({
            ...streamRun,
            runId,
            build,
            parameters: requireParameters(),
            serverSettings: readServerSettings(),
            record: decodeAlmSevereRunRecord({
                evidence: streamRun.evidence,
                room,
                streamWindowMs: computeAlmSevereStreamWindowMs(phaseLengths)
            })
        }));
    }
    finally {
        await run.close();
    }
});

function readParameters(): AlmSevereRunParameters {
    return decodeAlmSevereRunParameters({
        condition: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION,
        carrier: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_CARRIER,
        seed: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_SEED,
        outputDirectory: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_OUTPUT_DIR,
        settledMs: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_SETTLED_MS,
        badMs: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_BAD_MS,
        recoveryMs: process.env.RALLAR_BLACK_BOX_ALM_SEVERE_RECOVERY_MS,
        apiMode: process.env.RALLAR_BLACK_BOX_API_MODE,
        recorderDirectory: process.env.RALLAR_BLACK_BOX_STORAGE_DIR,
        relayedApiPort: process.env.RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT,
        networkImpairment: process.env.RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT,
        apiBaseUrl: readFullStackConfig().apiBaseUrl
    }, getAlmSevereEntryLimitOfBuild()).fold((issues) => {
        throw new RangeError(`The severe-environment run is refused: ${issues.join(' ')}`);
    }, (decoded) => decoded);
}

function requireParameters(): AlmSevereRunParameters {
    if (parameters === undefined) {
        throw new Error('RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION names no condition.');
    }
    return parameters;
}

async function openRelays({ networkRelays }: AlmSevereRunParameters): Promise<AlmLaneNetworkRelays> {
    return (await AlmLaneNetworkRelays.openDefault(networkRelays)).fold(({ relay, reason }) => {
        throw new Error(`The ${relay} relay did not open: ${reason}`);
    }, (opened) => opened);
}

/** Writes what the run left either way, and then fails the test of a refused run with its issues. */
async function writeRunFile(result: ReturnType<typeof createAlmSevereRunFile>): Promise<void> {
    const { outputDirectory } = requireParameters();
    const file = result.fold<AlmSevereRunFile | AlmSevereRefusedRunFile>((refused) => refused, (recorded) => recorded);
    const filePath = path.join(outputDirectory, toAlmSevereRunFileName(file));
    await mkdir(outputDirectory, { recursive: true });
    await writeFile(filePath, `${JSON.stringify(file, undefined, 2)}\n`);
    if (file.kind === 'refused-run') {
        throw new Error(`The run left no record, and ${filePath} holds what it left: ${toIssueText(file.issues)}`);
    }
    console.info(`Severe-environment run recorded in ${filePath}`);
}

function readBuild(): AlmSevereRunBuild {
    return readDefaultRunBuild().fold((issues) => {
        throw new Error(`The severe-environment run is refused: ${issues.join(' ')}`);
    }, (build) => build);
}

function readServerSettings(): Readonly<Record<string, string>> {
    return Object.fromEntries(
        SERVER_SETTING_NAMES.map((name) => [name, process.env[name] ?? 'the product\'s default'])
    );
}

function toIssueText(issues: readonly string[]): string {
    const more = issues.length - MAX_REPORTED_ISSUES;
    return issues.slice(0, MAX_REPORTED_ISSUES).join('; ') + (more > 0 ? `; and ${more} more` : '');
}
