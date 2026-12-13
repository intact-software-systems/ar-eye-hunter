import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    decodeObservation,
    type MixedRtcObservation
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { isJsonObject } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';

import { createCloudflareLaunchScript, hostedEndpoints } from './join-mixed-rtc-agent.ts';

export interface CloudflareCollection {
    readonly observations: readonly MixedRtcObservation[];
    readonly complete: boolean;
}

const execute = promisify(execFile);
const readSamples = `async ({page})=>{
    const browser=page.context().browser();
    const pages=browser ? browser.contexts().flatMap(context=>context.pages()) : page.context().pages();
    const agents=pages.filter(candidate=>new URL(candidate.url()).origin===${JSON.stringify(hostedEndpoints.origin)});
    if(agents.length!==1){throw new Error('Missing or ambiguous agent');}
    return agents[0].evaluate(()=>{
        const query=new URLSearchParams(location.search);
        const samples=window.mixedRtcSamples.map(({selected,local,remote,currentRoundTripTime})=>
            ({selected,local,remote,currentRoundTripTime}));
        return {runId:query.get('runId'),agentId:query.get('agentId'),samples};
    });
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
    private readonly sessions = new Map<string, string>();
    private readonly runId: string;
    private readonly roster: MixedRoster;

    constructor(runId: string, roster: MixedRoster) {
        this.runId = runId;
        this.roster = roster;
    }

    get acquired(): number {
        return this.sessions.size;
    }

    async start(signal: AbortSignal): Promise<boolean> {
        for (const agentId of this.roster.cloudflare) {
            signal.throwIfAborted();
            // Finish an in-flight create even on cancellation so its session can be deleted.
            const acquired = await execute('cf', [
                'browser-run',
                'devtools',
                'browser',
                'create',
                '--keep-alive',
                '540000'
            ], { timeout: 30000 });
            const session = JSON.parse(acquired.stdout).sessionId;
            if (
                typeof session !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/.test(session) ||
                this.sessions.has(session)
            ) {
                return false;
            }
            this.sessions.set(session, agentId);
            const script = createCloudflareLaunchScript(this.runId, agentId);
            const launch = await runBrowserScript(session, script, signal);
            if (!isJsonObject(launch) || launch.launched !== true) {
                return false;
            }
        }
        return true;
    }

    async readObservations(signal: AbortSignal): Promise<CloudflareCollection> {
        const observations: MixedRtcObservation[] = [];
        let complete = true;
        for (const [session, agentId] of this.sessions) {
            if (signal.aborted) {
                return { observations, complete: false };
            }
            const result = await runBrowserScript(session, readSamples, signal).catch(() => null);
            if (
                !isJsonObject(result) || result.runId !== this.runId || result.agentId !== agentId ||
                !Array.isArray(result.samples)
            ) {
                complete = false;
                continue;
            }
            for (const sample of result.samples) {
                if (!isJsonObject(sample) || sample.agentId !== undefined || sample.runId !== undefined) {
                    complete = false;
                    continue;
                }
                const decoded = decodeObservation(this.runId, { ...sample, agentId, runId: this.runId }, this.roster);
                if (!decoded.length) {
                    complete = false;
                }
                observations.push(...decoded);
            }
        }
        return { observations, complete };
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
    const body: JsonValue = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.stdout));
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
