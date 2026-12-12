import { randomUUID } from 'node:crypto';
import type { Browser, Page } from 'playwright';

import { createRunnerAgentLaunchUrl } from '../../../apps/rallar-black-box/src/runner-agent-launch.ts';
import type { JsonComparisonObject } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import { observeSelectedPairs } from './observe-selected-pairs.ts';

export interface MixedRtcAgent {
    readonly agentId: string;
    readonly page: Page;
}

interface MixedRtcRun {
    readonly agentId: string;
    readonly runId: string;
    readonly signal: AbortSignal;
}

const apiBaseUrl = 'https://api.rallar.intactss.com';

export async function joinMixedRtcAgent(
    browser: Browser,
    provider: keyof MixedRoster,
    run: MixedRtcRun
): Promise<MixedRtcAgent> {
    const { agentId } = run;
    const context = browser.contexts()[0] ?? await browser.newContext();
    const page = context.pages()[0] ?? await context.newPage();
    await page.addInitScript(observeSelectedPairs);
    const username = 'rtc-' + randomUUID().slice(0, 16);
    const ticket = await readAgentTicket({ agentId, username, apiBaseUrl }, run.signal);
    const url = createMixedAgentUrl(run.runId, provider, { username, agentId });
    url.hash = new URLSearchParams({ agentSessionTicket: ticket }).toString();
    run.signal.throwIfAborted();
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return { agentId, page };
}

export function createCloudflareLaunchScript(runId: string, agentId: string): string {
    const username = 'rtc-' + randomUUID().slice(0, 16);
    const url = createMixedAgentUrl(runId, 'cloudflare', { username, agentId });
    const settings = { agentId, username, apiBaseUrl, launch: url.href };
    // Serialize only public launch settings. Credentials and the ticket stay inside the disposable page.
    return `async ({page})=>{
        await page.goto(${JSON.stringify(url.origin)},{waitUntil:'domcontentloaded'});
        return page.evaluate(async settings=>{
            const ticket=await (${readAgentTicket.toString()})(settings,AbortSignal.timeout(25000));
            const url=new URL(settings.launch);
            url.hash=new URLSearchParams({agentSessionTicket:ticket}).toString();
            location.replace(url.href);
            return {launched:true};
        },${JSON.stringify(settings)});
    }`;
}

function createMixedAgentUrl(
    runId: string,
    provider: keyof MixedRoster,
    { username, agentId }: Pick<TicketRequest, 'username' | 'agentId'>
): URL {
    const url = new URL(createRunnerAgentLaunchUrl({
        origin: 'https://blackbox.rallar.intactss.com',
        providerMode: 'browser-rallar',
        controlWsUrl: 'wss://control.rallar.intactss.com/control',
        runId,
        agentId,
        groupId: runId,
        apiBaseUrl,
        applicationId: 'rallar-server',
        workspaceId: 'default',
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

interface TicketRequest {
    readonly agentId: string;
    readonly username: string;
    readonly apiBaseUrl: string;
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
