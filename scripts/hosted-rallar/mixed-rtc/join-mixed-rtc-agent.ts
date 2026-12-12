import { randomUUID } from 'node:crypto';
import type { Browser, Page } from 'playwright';

import { createRunnerAgentLaunchUrl } from '../../../apps/rallar-black-box/src/runner-agent-launch.ts';
import type { JsonComparisonObject } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import { mixedRtcRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { observeSelectedPairs } from './observe-selected-pairs.ts';

export interface MixedRtcAgent {
    readonly agentId: string;
    readonly page: Page;
}

const apiBaseUrl = 'https://api.rallar.intactss.com';

export async function joinMixedRtcAgent(
    browser: Browser,
    provider: keyof typeof mixedRtcRoster,
    run: MixedRtcRun
): Promise<MixedRtcAgent> {
    const agentId = mixedRtcRoster[provider][0];
    const context = browser.contexts()[0] ?? await browser.newContext();
    const page = context.pages()[0] ?? await context.newPage();
    await page.addInitScript(observeSelectedPairs);
    const username = 'rtc-' + randomUUID().slice(0, 16);
    const ticket = await readAgentTicket(agentId, username, run.signal);
    const url = new URL(createRunnerAgentLaunchUrl({
        origin: 'https://blackbox.rallar.intactss.com',
        providerMode: 'browser-rallar',
        controlWsUrl: 'wss://control.rallar.intactss.com/control',
        runId: run.runId,
        agentId,
        groupId: run.runId,
        apiBaseUrl,
        applicationId: 'rallar-server',
        workspaceId: 'default',
        authStorage: 'session',
        actor: username,
        agentSessionTicket: ticket
    }));
    url.searchParams.set('fleetProvider', provider === 'github' ? 'github-actions' : 'cloudflare');
    url.searchParams.set('fleetRegion', 'unknown');
    url.searchParams.set('rtcCaptureMode', 'native');
    run.signal.throwIfAborted();
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return { agentId, page };
}

export async function readSelectedPairs(agent: MixedRtcAgent, runId: string): Promise<JsonComparisonObject[]> {
    const samples: JsonComparisonObject[] = await agent.page.evaluate(() => Reflect.get(window, 'mixedRtcSamples'));
    return samples.map((sample) => ({ ...sample, runId, agentId: agent.agentId }));
}

interface MixedRtcRun {
    readonly runId: string;
    readonly signal: AbortSignal;
}

async function readAgentTicket(agentId: string, username: string, signal: AbortSignal): Promise<string> {
    const credentials = { username, password: randomUUID() + randomUUID() };
    const request = async (path: string, body: object, headers: Record<string, string>) => {
        const response = await fetch(apiBaseUrl + '/api/auth/' + path + '/requests/' + randomUUID(), {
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
