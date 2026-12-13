import {
    expect,
    test,
    type APIRequestContext,
    type Browser,
    type BrowserContext
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
    mkdtempSync,
    readFileSync,
    rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { JsonComparisonObject, JsonValue } from '@shared-test/json-compare/compare-json-values.ts';
import { BROWSER_TEST_HARNESS_MARGIN_MS } from '@shared-test/rallar-bb-test/browser-test-budgets/browser-test-harness-margin-ms.ts';
import { CONTROL_AGENT_OPENING_TIMEOUT_MS } from '@shared-test/rallar-bb-test/browser-test-budgets/control-agent-opening-timeout-ms.ts';
import { CONTROL_REQUEST_TIMEOUT_MS } from '@shared-test/rallar-bb-test/browser-test-budgets/control-request-timeout-ms.ts';
import type { MixedRoster } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { isJsonObject } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { decodeDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';

import { readFullStackApiBaseUrl } from '../../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import {
    joinMixedRtcPage,
    MIXED_RTC_NAVIGATION_TIMEOUT_MS,
    readSelectedPairs,
    type MixedRtcAgent
} from '../../../../scripts/hosted-rallar/mixed-rtc/join-mixed-rtc-agent.ts';
import { readFleetEvents } from '../../../../scripts/hosted-rallar/mixed-rtc/read-fleet-events.ts';
import { readMixedRtcRows } from '../../../../scripts/hosted-rallar/mixed-rtc/read-mixed-rtc-rows.ts';
import { computeMixedRosterState } from '../../../../scripts/hosted-rallar/mixed-rtc/run-hosted-recipe.ts';
import {
    FULL_STACK_CONTROL_BASE_URL,
    FULL_STACK_CONTROL_WS_URL,
    FULL_STACK_SPA_ORIGIN
} from '../full-stack-helpers.ts';
import {
    AGENTS_IN_GROUP_POLL_TIMEOUT_MS,
    computeDistributedRunToPassedWaitMs,
    runToPassed
} from './distributed-control.ts';

interface LocalMixedRtcStack {
    readonly browser: Browser;
    readonly request: APIRequestContext;
}

interface LocalMixedRtcEvidence {
    readonly runId: string;
    readonly rows: readonly JsonComparisonObject[];
    readonly events: readonly JsonValue[];
    readonly samples: readonly JsonComparisonObject[];
}

export async function runLocalMixedRtc(
    { browser, request }: LocalMixedRtcStack,
    roster: MixedRoster
): Promise<LocalMixedRtcEvidence> {
    const runId = 'local-' + randomUUID();
    const browsers = new LocalMixedRtcBrowsers();
    let phase = 'preparation';
    try {
        const manifest = prepareMixedRtc(runId, roster);
        test.setTimeout(computeLocalMixedRtcTimeoutMs(manifest, roster));

        phase = 'browser launch';
        const agents = await browsers.open(browser, runId, roster);

        phase = 'exact roster';
        await expect.poll(() => readRosterState(runId, roster), { timeout: AGENTS_IN_GROUP_POLL_TIMEOUT_MS }).toBe(
            'ready'
        );
        phase = 'distributed recipe';
        await runToPassed(request, manifest);
        phase = 'evidence';
        const [rows, evidence] = await Promise.all([
            readLocalControl(runId, '/results.jsonl').then((response) => readMixedRtcRows(response, 'results')),
            readLocalRtcObservations(runId, agents)
        ]);
        return { runId, rows, ...evidence };
    }
    catch {
        // Launch and controller errors can contain tickets, URLs and complete snapshots.
        throw new Error('Local mixed RTC failed during ' + phase);
    }
    finally {
        await browsers.close();
    }
}

class LocalMixedRtcBrowsers {
    private readonly contexts: BrowserContext[] = [];

    async open(browser: Browser, runId: string, roster: MixedRoster): Promise<MixedRtcAgent[]> {
        const endpoints = {
            apiBaseUrl: readFullStackApiBaseUrl(),
            origin: FULL_STACK_SPA_ORIGIN,
            controlWsUrl: FULL_STACK_CONTROL_WS_URL
        };
        const agents: MixedRtcAgent[] = [];
        for (const provider of ['github', 'cloudflare'] as const) {
            for (const agentId of roster[provider]) {
                const context = await browser.newContext();
                this.contexts.push(context);
                const page = await context.newPage();
                const signal = AbortSignal.timeout(CONTROL_AGENT_OPENING_TIMEOUT_MS);
                agents.push(await joinMixedRtcPage(page, endpoints, { runId, agentId, provider, signal }));
            }
        }
        return agents;
    }

    async close(): Promise<void> {
        const closed = await Promise.allSettled(this.contexts.map((context) => context.close()));
        if (closed.some((result) => result.status === 'rejected')) {
            throw new Error('Local mixed RTC browser cleanup failed');
        }
    }
}

/** Preparation, serial ticket and navigation waits, exact roster poll, distributed run and parallel evidence reads. */
function computeLocalMixedRtcTimeoutMs(manifest: RallarBlackBoxDistributedRunManifest, roster: MixedRoster): number {
    const count = roster.github.length + roster.cloudflare.length;
    return BROWSER_TEST_HARNESS_MARGIN_MS + CONTROL_REQUEST_TIMEOUT_MS +
        count * (CONTROL_AGENT_OPENING_TIMEOUT_MS + MIXED_RTC_NAVIGATION_TIMEOUT_MS) + AGENTS_IN_GROUP_POLL_TIMEOUT_MS +
        computeDistributedRunToPassedWaitMs(manifest) + CONTROL_REQUEST_TIMEOUT_MS;
}

function prepareMixedRtc(runId: string, roster: MixedRoster): RallarBlackBoxDistributedRunManifest {
    const root = mkdtempSync(join(tmpdir(), 'mixed-rtc-'));
    try {
        execFileSync(process.execPath, [
            'scripts/hosted-rallar/mixed-rtc/prepare.ts',
            runId,
            root,
            String(roster.github.length),
            String(roster.cloudflare.length)
        ], { stdio: 'ignore', timeout: CONTROL_REQUEST_TIMEOUT_MS });
        const prepared: JsonValue = JSON.parse(readFileSync(join(root, runId, 'roster.json'), 'utf8'));
        const manifest = decodeDistributedRunManifest(
            JSON.parse(readFileSync(join(root, runId, 'manifest.json'), 'utf8'))
        ).right;
        if (
            !manifest || !isDeepStrictEqual(prepared, roster) || manifest.controlRunId !== runId ||
            manifest.group.groupId !== runId || manifest.distributedRunId !== 'dist-' + runId
        ) {
            throw new Error('Invalid prepared mixed RTC run');
        }
        return manifest;
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
}

async function readLocalRtcObservations(
    runId: string,
    agents: readonly MixedRtcAgent[]
): Promise<Pick<LocalMixedRtcEvidence, 'events' | 'samples'>> {
    if (agents.length === 2) {
        const samples = await Promise.all(agents.map((agent) => readSelectedPairs(agent, runId)));
        return { samples: samples.flat(), events: [] };
    }
    const events = await readFleetEvents(await readLocalControl(runId, '/events.jsonl'), runId);
    return { events, samples: [] };
}

async function readRosterState(runId: string, roster: MixedRoster): Promise<'waiting' | 'ready'> {
    const response = await readLocalControl(runId, '');
    if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404) {
            return 'waiting';
        }
        throw new Error('Cannot read local control run');
    }
    const snapshot: JsonValue = await response.json();
    const state = isJsonObject(snapshot) ? computeMixedRosterState(runId, snapshot, roster) : 'invalid';
    if (state === 'invalid') {
        throw new Error('Unexpected local roster');
    }
    return state;
}

function readLocalControl(runId: string, suffix: string): Promise<Response> {
    return fetch(FULL_STACK_CONTROL_BASE_URL + '/runs/' + runId + suffix, {
        redirect: 'error',
        signal: AbortSignal.timeout(CONTROL_REQUEST_TIMEOUT_MS)
    });
}
