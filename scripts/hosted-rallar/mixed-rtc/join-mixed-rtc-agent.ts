import { randomUUID } from 'node:crypto';
import type { Browser, Page } from 'playwright';

import { createRunnerAgentLaunchUrl } from '../../../apps/rallar-black-box/src/runner-agent-launch.ts';
import type { JsonComparisonObject } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { mixedRtcRoomScope } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { observeSelectedPairs } from './observe-selected-pairs.ts';

export interface MixedRtcAgent {
    readonly agentId: string;
    readonly page: Page;
}

/** Time for a ticket-bearing page to load its initial document. */
export const MIXED_RTC_NAVIGATION_TIMEOUT_MS = 30_000;

interface MixedRtcRun {
    readonly agentId: string;
    readonly runId: string;
    readonly signal: AbortSignal;
}

interface MixedRtcEndpoints {
    readonly origin: string;
    readonly apiBaseUrl: string;
    readonly controlWsUrl: string;
}

interface MixedAgentLaunch {
    readonly provider: keyof MixedRoster;
    readonly runId: string;
    readonly agentId: string;
    readonly username: string;
}

interface TicketRequest {
    readonly agentId: string;
    readonly username: string;
    readonly apiBaseUrl: string;
}

export const hostedEndpoints: MixedRtcEndpoints = {
    origin: 'https://blackbox.rallar.intactss.com',
    apiBaseUrl: 'https://api.rallar.intactss.com',
    controlWsUrl: 'wss://control.rallar.intactss.com/control'
};

export async function joinMixedRtcAgent(
    browser: Browser,
    provider: keyof MixedRoster,
    run: MixedRtcRun
): Promise<MixedRtcAgent> {
    const context = browser.contexts()[0] ?? await browser.newContext();
    const page = context.pages()[0] ?? await context.newPage();
    return joinMixedRtcPage(page, hostedEndpoints, { ...run, provider });
}

export async function joinMixedRtcPage(
    page: Page,
    endpoints: MixedRtcEndpoints,
    run: MixedRtcRun & { readonly provider: keyof MixedRoster; }
): Promise<MixedRtcAgent> {
    const { agentId, provider, runId } = run;
    await page.addInitScript(observeSelectedPairs);
    const username = 'rtc-' + randomUUID().slice(0, 16);
    const ticket = await readAgentTicket({ agentId, username, apiBaseUrl: endpoints.apiBaseUrl }, run.signal);
    const url = createMixedAgentUrl(endpoints, { runId, provider, username, agentId });
    url.hash = new URLSearchParams({ agentSessionTicket: ticket }).toString();
    run.signal.throwIfAborted();
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: MIXED_RTC_NAVIGATION_TIMEOUT_MS });
    return { agentId, page };
}

export function createCloudflareLaunchScript(runId: string, agentId: string): string {
    const username = 'rtc-' + randomUUID().slice(0, 16);
    const url = createMixedAgentUrl(hostedEndpoints, { runId, provider: 'cloudflare', username, agentId });
    const settings = { agentId, username, apiBaseUrl: hostedEndpoints.apiBaseUrl, launch: url.href };
    // Serialize only public launch settings. Credentials and the ticket stay inside the disposable page.
    return `async ({page})=>{
        await page.addInitScript(${observeSelectedPairs.toString()});
        await page.goto(${JSON.stringify(url.origin)},{waitUntil:'domcontentloaded'});
        await page.evaluate(async settings=>{
            const ticket=await (${readAgentTicket.toString()})(settings,AbortSignal.timeout(25000));
            const url=new URL(settings.launch);
            url.hash=new URLSearchParams({agentSessionTicket:ticket}).toString();
            location.replace(url.href);
        },${JSON.stringify(settings)});
        await page.waitForFunction(expected=>{
            const query=new URLSearchParams(location.search);
            return query.get('runId')===expected.runId && query.get('agentId')===expected.agentId &&
                Array.isArray(window.mixedRtcSamples);
        },${JSON.stringify({ runId, agentId })});
        return {launched:true};
    }`;
}

function createMixedAgentUrl(
    endpoints: MixedRtcEndpoints,
    { runId, provider, username, agentId }: MixedAgentLaunch
): URL {
    const url = new URL(createRunnerAgentLaunchUrl({
        ...endpoints,
        providerMode: 'browser-rallar',
        runId,
        agentId,
        groupId: runId,
        ...mixedRtcRoomScope,
        authStorage: 'session',
        actor: username,
        restoreSession: true
    }));
    url.searchParams.set('fleetProvider', provider === 'github' ? 'github-actions' : 'cloudflare');
    url.searchParams.set('fleetRegion', 'unknown');
    url.searchParams.set('rtcCaptureMode', 'native');
    return url;
}

export async function readSelectedPairs(agent: MixedRtcAgent, runId: string): Promise<JsonComparisonObject[]> {
    const samples: JsonComparisonObject[] = await agent.page.evaluate(() => Reflect.get(window, 'mixedRtcSamples'));
    return samples.map((sample) => ({ ...sample, runId, agentId: agent.agentId }));
}

async function readAgentTicket({ agentId, username, apiBaseUrl }: TicketRequest, signal: AbortSignal): Promise<string> {
    const credentials = { username, password: crypto.randomUUID() + crypto.randomUUID() };
    const request = async (path: string, body: object, headers: Record<string, string>) => {
        const response = await fetch(apiBaseUrl + '/api/auth/' + path + '/requests/' + crypto.randomUUID(), {
            method: 'POST',
            redirect: 'error',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
            signal
        });
        if (!response.ok) {
            throw new Error('Rallar agent authorization failed');
        }
        return response.json();
    };
    await request('register', credentials, {});
    const auth = await request('login', credentials, {});
    if (typeof auth?.accessToken !== 'string' || typeof auth.clientId !== 'string') {
        throw new Error('Invalid agent login');
    }
    const response = await request('agent-session-tickets', { agentIds: [agentId] }, {
        authorization: 'Bearer ' + auth.accessToken,
        'x-client-id': auth.clientId
    });
    const ticket = response?.tickets?.[0]?.ticket;
    if (
        response?.tickets?.length !== 1 || response.tickets[0]?.agentId !== agentId || typeof ticket !== 'string' ||
        !ticket
    ) {
        throw new Error('No agent ticket');
    }
    return ticket;
}
