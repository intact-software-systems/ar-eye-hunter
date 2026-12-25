import { test as base } from '@playwright/test';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import path from 'node:path';

import { toFullStackApiListenBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-api-listen-address.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { AlmLaneNetworkRelays } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import { decodeAlmSevereRunRecord } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-run-record.ts';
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

import { ALM_SEVERE_CELL_LONGEST_BAD_MS } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cell-impairment.ts';
import {
    ALM_SEVERE_CELLS_START_LIMIT_MS,
    createNotRunAlmSevereCells
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/run-alm-severe-cells-in-turn.ts';
import { readDefaultRunBuild } from './alm-severe-environment/read-run-build.ts';
import { runAlmSevereCells, type RunAlmSevereCellsInput } from './alm-severe-environment/run-alm-severe-cells.ts';
import { runAlmSevereStream, toAlmSevereStreamManifest } from './alm-severe-environment/run-alm-severe-stream.ts';
import { toAlmLaneProcessor } from './announce-alm-lane-runner-speed.ts';
import { computeDistributedRunPassedWaitMs } from './distributed-recipes/distributed-control.ts';
import { createAgentRun } from './full-stack-agent-run.ts';
import { readFullStackConfig, uniqueSuffix } from './full-stack-helpers.ts';

interface ProfileFixtures {
    /** Opens the relays before the first page; the fixture closes them after the last, a test that timed out included. */
    readonly openNetworkRelays: () => Promise<AlmLaneNetworkRelays>;
}

/** What the stream and every cell of one run share. */
interface ProfileRun
    extends
        Pick<
            RunAlmSevereCellsInput,
            'browser' | 'request' | 'testInfo' | 'relays' | 'runId' | 'apiBaseUrl' | 'apiListenBaseUrl'
        > {
    readonly build: AlmSevereRunBuild;
}

/** The pages open one after another, each through a sign-in, and close again. */
const PAGES_TIMEOUT_MS = 5 * 60_000;

/** The last cell to start, at its worst, with its pages. */
const CELLS_TIMEOUT_MS = ALM_SEVERE_CELLS_START_LIMIT_MS + ALM_SEVERE_CELL_LONGEST_BAD_MS + PAGES_TIMEOUT_MS;

/** Only a run that names a condition is one of the profile; no other run decodes anything or starts anything. */
const parameters = process.env.RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION === undefined ? undefined : readParameters();

/** The API's variables that change what a run measures. A record names each, so runs that differ in one are not joined. */
const SERVER_SETTING_NAMES = [
    'RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS',
    'RALLAR_WS_CAPACITY_LIMITS_JSON',
    'RALLAR_WS_COMPRESSION'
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

test(
    'records the stream and the cells of one severe-environment run',
    async ({ browser, request, openNetworkRelays }, testInfo) => {
        test.skip(parameters === undefined, 'RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION names no condition');
        test.setTimeout(PAGES_TIMEOUT_MS);
        const { condition, carrier, seed, networkRelays } = requireParameters();
        // Before a page opens: a run that cannot name its build is refused.
        const build = readBuild();
        const { apiBaseUrl } = readFullStackConfig();
        const profileRun: ProfileRun = {
            browser,
            request,
            testInfo,
            build,
            relays: await openNetworkRelays(),
            runId: `alm-severe-${condition.name}-${carrier}-seed-${seed}-${uniqueSuffix()}`,
            apiBaseUrl,
            apiListenBaseUrl: toFullStackApiListenBaseUrl(apiBaseUrl, networkRelays.apiListenPort)
        };
        const file = await recordStream(profileRun);
        if (process.env.TRIAL_NO_CELLS) return;
        // The stream's record is written: nothing that becomes of a cell can take it away.
        test.setTimeout(testInfo.timeout + CELLS_TIMEOUT_MS);
        await runAlmSevereCells({
            ...profileRun,
            parameters: requireParameters(),
            recordCells: async (cells) => {
                await writeRunFile({ ...file, cells });
            }
        });
    }
);

/** Runs the stream on pages of its own and writes the run's file; a run that left no record ends here. */
async function recordStream(profileRun: ProfileRun): Promise<AlmSevereRunFile> {
    const { request, relays, runId, build, apiListenBaseUrl } = profileRun;
    const { condition, carrier, phaseLengths } = requireParameters();
    const run = await createAgentRun({
        ...profileRun,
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
            apiListenBaseUrl
        });
        return await writeStreamFile(createAlmSevereRunFile({
            ...streamRun,
            runId,
            build,
            processor: toAlmLaneProcessor(cpus()),
            parameters: requireParameters(),
            serverSettings: readServerSettings(),
            cells: createNotRunAlmSevereCells(requireParameters().carrier, 'the run ended before it'),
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
}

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

/** Writes what the stream left either way, and then fails the test of a refused run with its issues. */
async function writeStreamFile(result: ReturnType<typeof createAlmSevereRunFile>): Promise<AlmSevereRunFile> {
    const file = result.fold<AlmSevereRunFile | AlmSevereRefusedRunFile>((refused) => refused, (recorded) => recorded);
    const filePath = await writeRunFile(file);
    if (file.kind === 'refused-run') {
        throw new Error(`The run left no record, and ${filePath} holds what it left: ${toIssueText(file.issues)}`);
    }
    console.info(`Severe-environment run recorded in ${filePath}`);
    return file;
}

/** Writes the whole file beside its place and renames it, so a run killed meanwhile leaves the one before. */
async function writeRunFile(file: AlmSevereRunFile | AlmSevereRefusedRunFile): Promise<string> {
    const { outputDirectory } = requireParameters();
    const filePath = path.join(outputDirectory, toAlmSevereRunFileName(file));
    await mkdir(outputDirectory, { recursive: true });
    await writeFile(`${filePath}.partial`, `${JSON.stringify(file, undefined, 2)}\n`);
    await rename(`${filePath}.partial`, filePath);
    return filePath;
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
