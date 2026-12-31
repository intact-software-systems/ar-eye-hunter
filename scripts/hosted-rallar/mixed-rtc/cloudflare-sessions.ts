import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    decodeObservation,
    type MixedRtcObservation
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { isJsonObject } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import type {
    CloudflareCollection,
    CloudflareRead
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-cloudflare-collection.ts';

import {
    decodeNetworkPlacement,
    toNetworkPlacement,
    type NetworkPlacement
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-network-placement.ts';

import { createCloudflareLaunchScript, hostedEndpoints, issueMixedRunToken } from './join-mixed-rtc-agent.ts';
import { NETWORK_TRACE_URL } from './read-network-placement.ts';

interface ObserverRead {
    readonly status: CloudflareRead['status'];
    readonly observations: readonly MixedRtcObservation[];
}

const execute = promisify(execFile);
const readSamples = `async ({page})=>{
    const browser=page.context().browser();
    const pages=browser ? browser.contexts().flatMap(context=>context.pages()) : page.context().pages();
    const agents=pages.filter(candidate=>new URL(candidate.url()).origin===${JSON.stringify(hostedEndpoints.origin)});
    if(agents.length!==1){throw new Error('Missing or ambiguous agent');}
    const evidence=await agents[0].evaluate(()=>{
        const query=new URLSearchParams(location.search);
        const samples=window.mixedRtcSamples.map(({selected,local,remote,currentRoundTripTime})=>
            ({selected,local,remote,currentRoundTripTime}));
        return {runId:query.get('runId'),agentId:query.get('agentId'),samples};
    });
    let trace='';
    let probe;
    try {
        probe=await agents[0].context().newPage();
        const response=await probe.goto(${
    JSON.stringify(NETWORK_TRACE_URL)
},{timeout:3000,waitUntil:'domcontentloaded'});
        if(response?.ok()){trace=await response.text();}
    } catch {} finally {
        await probe?.close().catch(()=>undefined);
    }
    return {...evidence,placement:(${toNetworkPlacement.toString()})(trace)};
}`;

export async function isCloudflareIdle(signal: AbortSignal): Promise<boolean> {
    try {
        const result = await execute('cf', ['browser-run', 'devtools', 'session', 'list', '--limit', '100'], {
            signal,
            timeout: 15000
        });
        const sessions: JsonValue = JSON.parse(result.stdout);
        return Array.isArray(sessions) && sessions.length === 0;
    }
    catch {
        return false;
    }
}

export class CloudflareSessions {
    private readonly locations = new Map<string, NetworkPlacement>();
    private readonly sessions = new Map<string, string>();
    private readonly runTokens = new Map<string, string>();
    private readonly runId: string;
    private readonly roster: MixedRoster;
    private readonly operatorToken: string;

    constructor(runId: string, roster: MixedRoster, operatorToken: string) {
        this.runId = runId;
        this.roster = roster;
        this.operatorToken = operatorToken;
    }

    get acquired(): number {
        return this.sessions.size;
    }

    get placement(): readonly NetworkPlacement[] {
        return this.roster.cloudflare.map((agent) => this.locations.get(agent) ?? toNetworkPlacement(''));
    }

    /** Before the first browser, since a browser costs its minutes also when its agent may not join. */
    async issueRunTokens(signal: AbortSignal): Promise<void> {
        const { runId, operatorToken } = this;
        await Promise.all(this.roster.cloudflare.map(async (agentId) => {
            const issued = await issueMixedRunToken(hostedEndpoints, { runId, agentId, operatorToken, signal });
            this.runTokens.set(agentId, issued);
        }));
    }

    async start(signal: AbortSignal): Promise<boolean> {
        const agents = this.roster.cloudflare;
        const createsPerSecond = 3;
        const width = agents.length > 15 ? createsPerSecond : 1;
        const nextStartMs: number[] = [];
        for (let offset = 0; offset < agents.length; offset += width) {
            const waitMs = (nextStartMs[offset] ?? 0) - performance.now();
            if (waitMs > 0) {
                await delay(Math.ceil(waitMs), undefined, { signal });
            }
            const batch = agents.slice(offset, offset + width);
            const launches = batch.map((agentId) => this.launch(agentId, signal));
            // Reuse each create slot after one second plus 50 ms of scheduling margin.
            nextStartMs[offset + createsPerSecond] = performance.now() + 1050;
            const results = await Promise.allSettled(launches);
            if (!results.every((result) => result.status === 'fulfilled' && result.value)) {
                return false;
            }
        }
        return true;
    }

    private async launch(agentId: string, signal: AbortSignal): Promise<boolean> {
        signal.throwIfAborted();
        const controlToken = this.runTokens.get(agentId);
        if (controlToken === undefined) {
            return false;
        }
        // A create can finish after cancellation. Register its session before observing the abort.
        const acquired = await execute(
            'cf',
            ['browser-run', 'devtools', 'browser', 'create', '--keep-alive', '540000'],
            { timeout: 30000 }
        );
        const session = JSON.parse(acquired.stdout).sessionId;
        if (
            typeof session !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/.test(session) ||
            this.sessions.has(session)
        ) {
            return false;
        }
        this.sessions.set(session, agentId);
        signal.throwIfAborted();
        const script = await createCloudflareLaunchScript(controlToken, {
            runId: this.runId,
            agentId,
            invitationCode: process.env.RALLAR_BLACK_BOX_INVITATION_CODE || undefined,
            signal
        });
        const launch = await runBrowserScript(session, script, signal);
        return isJsonObject(launch) && launch.launched === true;
    }

    async readObservations(signal: AbortSignal): Promise<CloudflareCollection> {
        const observations: MixedRtcObservation[] = [];
        const cloudflareReads: CloudflareRead[] = [];
        const byAgent = new Map(Array.from(this.sessions, ([session, agent]) => [agent, session]));
        const width = this.roster.cloudflare.length > 15 ? 5 : 1;
        for (let offset = 0; offset < this.roster.cloudflare.length; offset += width) {
            const agents = this.roster.cloudflare.slice(offset, offset + width);
            const batch = await Promise.all(
                agents.map((agent) => this.readObserver(byAgent.get(agent), agent, signal))
            );
            for (const read of batch) {
                const observer = this.roster.github.length + cloudflareReads.length + 1;
                cloudflareReads.push({ observer, status: read.status, samples: read.observations.length });
                observations.push(...read.observations);
            }
        }
        return { runId: this.runId, observations, cloudflareReads };
    }

    private async readObserver(
        session: string | undefined,
        agentId: string,
        signal: AbortSignal
    ): Promise<ObserverRead> {
        if (signal.aborted) {
            return { status: 'interrupted', observations: [] };
        }
        if (!session) {
            return { status: 'failed', observations: [] };
        }
        let result: JsonValue;
        try {
            result = await runBrowserScript(session, readSamples, signal);
        }
        catch {
            return { status: signal.aborted ? 'interrupted' : 'failed', observations: [] };
        }
        if (
            !isJsonObject(result) || result.runId !== this.runId || result.agentId !== agentId ||
            !Array.isArray(result.samples)
        ) {
            return { status: 'invalid', observations: [] };
        }
        const placement = decodeNetworkPlacement(result.placement);
        if (placement) {
            this.locations.set(agentId, placement);
        }
        if (!result.samples.length) {
            return { status: 'empty', observations: [] };
        }
        const observations: MixedRtcObservation[] = [];
        for (const sample of result.samples) {
            if (isJsonObject(sample) && sample.agentId === undefined && sample.runId === undefined) {
                observations.push(
                    ...decodeObservation(this.runId, { ...sample, agentId, runId: this.runId }, this.roster)
                );
            }
        }
        return { status: observations.length === result.samples.length ? 'success' : 'invalid', observations };
    }

    async close(): Promise<number> {
        const sessions = [...this.sessions.keys()];
        let count = 0;
        for (let offset = 0; offset < sessions.length; offset += 5) {
            const closed = await Promise.allSettled(
                sessions.slice(offset, offset + 5).map((session) =>
                    execute('cf', ['browser-run', 'devtools', 'browser', 'delete', session, '--force'], {
                        timeout: 15000
                    })
                )
            );
            count += closed.filter((result) => result.status === 'fulfilled').length;
        }
        return count;
    }
}

async function runBrowserScript(session: string, script: string, signal: AbortSignal): Promise<JsonValue> {
    const result = await execute('cf', [
        'browser-run',
        'script',
        'execute',
        session,
        '--text',
        '--library',
        'playwright',
        '--code',
        script
    ], { signal, timeout: 50000, encoding: 'buffer' });
    try {
        return decodeBrowserResult(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.stdout)));
    }
    catch {
        return null;
    }
}

function decodeBrowserResult(body: JsonValue): JsonValue {
    if (
        !isJsonObject(body) || (body.success !== undefined && body.success !== true) || body.error ||
        body.errors && (!Array.isArray(body.errors) || body.errors.length)
    ) {
        return null;
    }
    if (body.result === undefined) {
        return body;
    }
    if (
        body.samples !== undefined || body.runId !== undefined || body.agentId !== undefined ||
        body.launched !== undefined
    ) {
        return null;
    }
    return typeof body.result === 'string' ? JSON.parse(body.result) : body.result;
}
