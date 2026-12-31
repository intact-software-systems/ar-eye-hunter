import {
    expect,
    test,
    type APIRequestContext,
    type Browser,
    type BrowserContext,
    type Page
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
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import type { JsonComparisonObject, JsonValue } from '@shared-test/json-compare/compare-json-values.ts';
import {
    decodeBarrierArrival,
    decodeControlBarrierEnvelope
} from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import { BROWSER_TEST_HARNESS_MARGIN_MS } from '@shared-test/rallar-bb-test/browser-test-budgets/browser-test-harness-margin-ms.ts';
import { CONTROL_AGENT_OPENING_TIMEOUT_MS } from '@shared-test/rallar-bb-test/browser-test-budgets/control-agent-opening-timeout-ms.ts';
import { CONTROL_REQUEST_TIMEOUT_MS } from '@shared-test/rallar-bb-test/browser-test-budgets/control-request-timeout-ms.ts';
import { withBrowserCommandAbort } from '@shared-test/rallar-bb-test/browser/browser-command-cancellation.ts';
import { parseControlClientMessage, type ControlClientIdentity } from '@shared-test/rallar-bb-test/control-protocol.ts';
import type { MixedRoster } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeRecordedStarts,
    isJsonObject
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { decodeDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';

import { readFullStackApiBaseUrl } from '../../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { EndurancePage } from '../../../../scripts/hosted-rallar/mixed-rtc/endurance/endurance-page.ts';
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
    runToPassed,
    startDistributedRecipe
} from './distributed-control.ts';
import { LocalMembershipSchedule } from './local-membership-schedule.ts';

interface LocalMixedRtcStack {
    readonly browser: Browser;
    readonly request: APIRequestContext;
    readonly stagger?: boolean;
    readonly schedule?: LocalMembershipSchedule.Mode;
}

interface LocalEnduranceStart {
    readonly activation: 'active' | 'passive';
    readonly runId: string;
    readonly roster: MixedRoster;
    readonly signal: AbortSignal;
}

interface LocalBrowserLaunch {
    readonly browser: Browser;
    readonly runId: string;
    readonly roster: MixedRoster;
    readonly endurance: AbortSignal | undefined;
}

interface LocalBrowserFleet {
    readonly agents: MixedRtcAgent[];
    readonly observers: EndurancePage[];
}

interface StaggerTiming {
    readonly arrivalMs: number[];
    readonly verdictMs: number[];
}

interface LocalMixedRtcEvidence {
    readonly joins: LocalMembershipSchedule.Timing | undefined;
    readonly timing: StaggerTiming;
    readonly runId: string;
    readonly rows: readonly JsonComparisonObject[];
    readonly events: readonly JsonValue[];
    readonly samples: readonly JsonComparisonObject[];
}

export async function runLocalMixedRtc(
    { browser, request, stagger, schedule }: LocalMixedRtcStack,
    roster: MixedRoster
): Promise<LocalMixedRtcEvidence> {
    const runId = 'local-' + randomUUID();
    const joins = schedule &&
        new LocalMembershipSchedule(schedule, runId, roster.github.length + roster.cloudflare.length);
    const browsers = new LocalMixedRtcBrowsers(stagger ? roster.cloudflare[0] : undefined, joins);
    let phase = 'preparation';
    try {
        const manifest = prepareMixedRtc(runId, roster);
        test.setTimeout(computeLocalMixedRtcTimeoutMs(manifest, roster));

        phase = 'browser launch';
        const { agents } = await browsers.open({ browser, runId, roster, endurance: undefined });

        phase = 'exact roster';
        await waitForRoster(runId, roster);
        phase = 'distributed recipe';
        await runToPassed(request, manifest, schedule ? () => allStartsRecorded(runId, roster) : undefined);
        phase = 'evidence';
        const [rows, events, samples] = await Promise.all([
            readLocalResults(runId),
            readLocalControl(runId, '/events.jsonl').then((response) => readFleetEvents(response, runId)),
            Promise.all(agents.map((agent) => readSelectedPairs(agent, runId)))
        ]);
        return { runId, rows, events, samples: samples.flat(), timing: browsers.timing, joins: joins?.computeTiming() };
    }
    catch {
        // Launch and controller errors can contain tickets, URLs and complete snapshots.
        throw new Error('Local mixed RTC failed during ' + phase);
    }
    finally {
        if (joins) {
            console.log(JSON.stringify({ schedule, joins: joins.computeTiming() }));
        }
        await browsers.close();
    }
}

async function waitForRoster(runId: string, roster: MixedRoster): Promise<void> {
    await expect.poll(() => readRosterState(runId, roster), { timeout: AGENTS_IN_GROUP_POLL_TIMEOUT_MS }).toBe('ready');
}

export class LocalMixedRtcBrowsers {
    private readonly contexts: BrowserContext[] = [];

    readonly timing: StaggerTiming = { arrivalMs: [], verdictMs: [] };
    private readonly lateAgentId: string | undefined;
    private readonly joins: LocalMembershipSchedule | undefined;

    constructor(lateAgentId?: string, joins?: LocalMembershipSchedule) {
        this.lateAgentId = lateAgentId;
        this.joins = joins;
    }

    async startEndurance(
        { browser, request }: Pick<LocalMixedRtcStack, 'browser' | 'request'>,
        { runId, roster, signal, activation }: LocalEnduranceStart
    ): Promise<EndurancePage[]> {
        const manifest = prepareMixedRtc(runId, roster, activation);
        const { observers } = await this.open({ browser, runId, roster, endurance: signal });
        await withBrowserCommandAbort(waitForRoster(runId, roster), signal);
        await withBrowserCommandAbort(startDistributedRecipe(request, manifest, signal), signal);
        return observers;
    }

    async open({ browser, runId, roster, endurance }: LocalBrowserLaunch): Promise<LocalBrowserFleet> {
        const endpoints = {
            apiBaseUrl: readFullStackApiBaseUrl(),
            origin: FULL_STACK_SPA_ORIGIN,
            controlWsUrl: FULL_STACK_CONTROL_WS_URL,
            controlHttpUrl: FULL_STACK_CONTROL_BASE_URL
        };
        const agents: MixedRtcAgent[] = [];
        const observers: EndurancePage[] = [];
        for (const provider of ['github', 'cloudflare'] as const) {
            for (const agentId of roster[provider]) {
                endurance?.throwIfAborted();
                const context = await browser.newContext();
                this.contexts.push(context);
                const page = await context.newPage();
                if (endurance) {
                    const agent = new EndurancePage(page, runId, agentId);
                    await agent.install();
                    observers.push(agent);
                }
                await this.joins?.register(page, agentId, agents.length);
                if (this.lateAgentId) {
                    await this.staggerControlTraffic(page, { runId, agentId });
                }
                const deadline = AbortSignal.timeout(CONTROL_AGENT_OPENING_TIMEOUT_MS);
                const signal = endurance ? AbortSignal.any([endurance, deadline]) : deadline;
                const join = joinMixedRtcPage(page, endpoints, {
                    runId,
                    agentId,
                    provider,
                    signal,
                    operatorToken: undefined,
                    invitationCode: undefined
                });
                agents.push(await withBrowserCommandAbort(join, endurance));
            }
        }
        return { agents, observers };
    }

    async close(): Promise<void> {
        const closed = await Promise.allSettled(this.contexts.map((context) => context.close()));
        if (closed.some((result) => result.status === 'rejected')) {
            throw new Error('Local mixed RTC browser cleanup failed');
        }
    }

    /** Delay real frames without changing their payloads, recipe budgets or the RTC data path. */
    private async staggerControlTraffic(page: Page, identity: ControlClientIdentity): Promise<void> {
        const control = new URL(FULL_STACK_CONTROL_WS_URL);
        async function hold(ms: number): Promise<number> {
            const start = performance.now();
            await delay(ms);
            return performance.now() - start;
        }
        await page.routeWebSocket((url) => url.host === control.host && url.pathname === control.pathname, (socket) => {
            const server = socket.connectToServer();
            let first = true;
            if (identity.agentId === this.lateAgentId) {
                socket.onMessage(async (frame) => {
                    const message = parseControlClientMessage(frame.toString());
                    if (
                        first && message.ok && message.envelope.kind === 'event' &&
                        decodeBarrierArrival(message.envelope.payload).right
                    ) {
                        first = false;
                        this.timing.arrivalMs.push(await hold(14_000));
                    }
                    server.send(frame);
                });
            }
            server.onMessage(async (frame) => {
                const verdict = decodeControlBarrierEnvelope(frame.toString(), identity).right;
                if (verdict?.barrierId === 'mixed-layout-1') {
                    this.timing.verdictMs.push(await hold(2_000));
                }
                socket.send(frame);
            });
        });
    }
}

/** Preparation, serial ticket and navigation waits, exact roster poll, distributed run and parallel evidence reads. */
function computeLocalMixedRtcTimeoutMs(manifest: RallarBlackBoxDistributedRunManifest, roster: MixedRoster): number {
    const count = roster.github.length + roster.cloudflare.length;
    return BROWSER_TEST_HARNESS_MARGIN_MS + CONTROL_REQUEST_TIMEOUT_MS +
        count * (CONTROL_AGENT_OPENING_TIMEOUT_MS + MIXED_RTC_NAVIGATION_TIMEOUT_MS) + AGENTS_IN_GROUP_POLL_TIMEOUT_MS +
        computeDistributedRunToPassedWaitMs(manifest) + CONTROL_REQUEST_TIMEOUT_MS;
}

function prepareMixedRtc(
    runId: string,
    roster: MixedRoster,
    activation?: LocalEnduranceStart['activation']
): RallarBlackBoxDistributedRunManifest {
    const root = mkdtempSync(join(tmpdir(), 'mixed-rtc-'));
    try {
        execFileSync(process.execPath, [
            'scripts/hosted-rallar/mixed-rtc/prepare.ts',
            runId,
            root,
            String(roster.github.length),
            String(roster.cloudflare.length),
            ...activation ? [activation === 'active' ? '--endurance-active' : '--endurance'] : []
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

async function allStartsRecorded(runId: string, roster: MixedRoster): Promise<boolean> {
    const assignments = [...roster.github, ...roster.cloudflare];
    const recorded = computeRecordedStarts(runId, assignments, await readLocalResults(runId));
    return recorded.length === assignments.length;
}

async function readLocalResults(runId: string): Promise<JsonComparisonObject[]> {
    return readMixedRtcRows(await readLocalControl(runId, '/results.jsonl'), 'results');
}

function readLocalControl(runId: string, suffix: string): Promise<Response> {
    return fetch(FULL_STACK_CONTROL_BASE_URL + '/runs/' + runId + suffix, {
        redirect: 'error',
        signal: AbortSignal.timeout(CONTROL_REQUEST_TIMEOUT_MS)
    });
}
