import {
    expect,
    test,
    type BrowserContext,
    type Page,
    type Route
} from '@playwright/test';
import type {
    ControlAgentSnapshot,
    ControlRunSnapshot,
    ControlRunToken,
    ControlServerSnapshot
} from '../../../packages/shared-test/rallar-bb-test/control-snapshots.ts';

const CONTROL_ROUTE = /https?:\/\/(?:localhost|127\.0\.0\.1):5180\/.*/;
const EXECUTE_ROUTE = '/?provider=simulated&v=1&experience=recipe-console&view=execute' +
    '&applicationId=rallar-server&workspaceId=default&roomId=execute-live-group';

test('opens three browser agents and selects the exact registered cohort from current UI controls', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await page.goto(EXECUTE_ROUTE);

    await page.getByLabel('Control run ID for new agents').fill('human-flow-run');
    await page.getByLabel('Agent ID prefix').fill('human-agent');
    await page.getByLabel('Agent count').fill('3');
    const childPages: Page[] = [];
    context.on('page', (child) => {
        if (child !== page) {
            childPages.push(child);
        }
    });
    await page.getByRole('button', { name: 'Open 3 browser agents' }).click();
    await expect.poll(() => childPages.length).toBe(3);

    await expect(page.getByText(
        '3 launched browser agents are ready and selected as targets.',
        { exact: true }
    )).toBeVisible();
    await expect(page.locator('[data-execute-targets]')).toContainText('3 selected');
    expect(control.tokenRequests).toHaveLength(3);
    expect(new Set(control.tokenRequests.map((value) => value.agentId)).size).toBe(3);
    expect(control.tokenRequests.every((value) => value.runId === 'human-flow-run'))
        .toBe(true);
    for (const child of childPages) {
        await child.close();
    }
});

test('lets an operator replace an already selected control run ID', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(EXECUTE_ROUTE);

    const runId = page.getByLabel('Control run ID for new agents');
    await runId.fill('selected-run');
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();
    await expect(page).toHaveURL(/controlRunId=selected-run/);
    await expect(runId).toHaveValue('selected-run');

    await runId.fill('replacement-run');
    await expect(runId).toHaveValue('replacement-run');
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();

    await expect.poll(() => control.tokenRequests.slice(-3)).toEqual([
        expect.objectContaining({ runId: 'replacement-run' }),
        expect.objectContaining({ runId: 'replacement-run' }),
        expect.objectContaining({ runId: 'replacement-run' })
    ]);
});

test('keeps the control run ID a person typed when the page selects another run by itself', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await page.goto(EXECUTE_ROUTE);
    const runId = page.getByLabel('Control run ID for new agents');
    await runId.fill('my-run');
    await page.getByLabel('Agent ID prefix').focus();

    control.registerAgent('run-of-somebody-else', 'other-agent');
    await expect(page).toHaveURL(/controlRunId=run-of-somebody-else/);

    await expect(runId).toHaveValue('my-run');
});

test('leaves the control run ID alone while a person is in the field', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await page.goto(EXECUTE_ROUTE);
    const runId = page.getByLabel('Control run ID for new agents');
    await runId.selectText();

    control.registerAgent('run-of-somebody-else', 'other-agent');
    await expect(page).toHaveURL(/controlRunId=run-of-somebody-else/);
    await page.keyboard.insertText('my-run');

    await expect(runId).toHaveValue('my-run');
});

test('takes the selected control run once a person leaves the field without typing', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await page.goto(EXECUTE_ROUTE);
    const runId = page.getByLabel('Control run ID for new agents');
    await runId.focus();

    control.registerAgent('run-of-somebody-else', 'other-agent');
    await expect(page).toHaveURL(/controlRunId=run-of-somebody-else/);
    await page.getByLabel('Agent ID prefix').focus();

    await expect(runId).toHaveValue('run-of-somebody-else');
});

test('follows the selected control run while nobody chose an ID, and always when a person selects one', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await page.goto(EXECUTE_ROUTE);
    const runId = page.getByLabel('Control run ID for new agents');
    await runId.fill('my-run');
    await runId.fill('');
    await page.getByLabel('Agent ID prefix').focus();

    control.registerAgent('first-run', 'first-agent');
    await expect(runId).toHaveValue('first-run');

    control.registerAgent('second-run', 'second-agent');
    await runId.fill('my-run');
    await chooseControlRun(page, 'second-run');
    await expect(runId).toHaveValue('second-run');
});

test('takes a control run a person selects again after no run was selected', async ({ context, page }) => {
    await installAgentLaunchControl(context, Date.now, {
        initialAgents: [
            { runId: 'first-run', agentId: 'first-agent' },
            { runId: 'second-run', agentId: 'second-agent' }
        ]
    });
    await page.goto(EXECUTE_ROUTE);
    const runId = page.getByLabel('Control run ID for new agents');
    await chooseControlRun(page, 'first-run');
    await runId.fill('my-run');
    await page.goBack();
    await expect(page).not.toHaveURL(/controlRunId=/);
    await expect(runId).toHaveValue('my-run');

    await chooseControlRun(page, 'first-run');

    await expect(runId).toHaveValue('first-run');
});

test('holds lifecycle actions while a new cohort registers beside existing agents', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now, {
        registerOnToken: false,
        initialAgents: [{ runId: 'cohort-run', agentId: 'existing-agent' }]
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${EXECUTE_ROUTE}&controlRunId=cohort-run`);

    await page.getByRole('button', { name: 'Add browser agents' }).click();
    await page.getByLabel('Agent ID prefix').fill('new-cohort');
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();

    const runway = page.locator('[data-execute-action-runway]');
    await expect(runway.getByRole('heading', {
        name: '0 of 3 browser agents ready'
    })).toBeVisible();
    await expect(runway.getByRole('button', { name: /Resolve/ })).toHaveCount(0);
    await expect(runway.getByRole('status')).toContainText(
        '0 of 3 browser agents ready'
    );
    await expect.poll(() => control.tokenRequests.length).toBe(3);

    control.registerAgent('cohort-run', control.tokenRequests[0].agentId);
    await runway.getByRole('button', { name: 'Refresh' }).click();
    await expect(runway.getByRole('status')).toContainText(
        '1 of 3 browser agents ready'
    );
});

test('blocks lifecycle actions while launch authority is prepared and recovers after a run switch', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now, {
        holdTokenResponses: true,
        initialAgents: [
            { runId: 'pending-run', agentId: 'pending-existing' },
            { runId: 'other-run', agentId: 'other-existing' }
        ]
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${EXECUTE_ROUTE}&controlRunId=pending-run`);
    await page.getByRole('button', { name: 'Add browser agents' }).click();
    await page.getByLabel('Agent ID prefix').fill('pending-cohort');
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();
    await expect.poll(() => control.tokenRequests.length).toBe(3);

    const runway = page.locator('[data-execute-action-runway]');
    await expect(runway.getByRole('button', { name: /Resolve|Create draft/ }))
        .toHaveCount(0);
    await expect(runway.getByRole('status')).toContainText(
        '0 of 3 browser agents ready'
    );

    await chooseControlRun(page, 'other-run');
    await expect(page).toHaveURL(/controlRunId=other-run/);
    control.releaseTokenResponses();
    await expect(page).toHaveURL(/controlRunId=other-run/);
    await expect(page.getByRole('button', { name: 'Copy 3 launch links' }))
        .toBeEnabled();
    await expect(runway.getByRole('button', { name: 'Resolve 1 target' }))
        .toBeVisible();
});

test('clears completed cohort gating when the selected control run changes', async ({ context, page }) => {
    await installAgentLaunchControl(context, Date.now, {
        registerOnToken: false,
        initialAgents: [
            { runId: 'first-run', agentId: 'first-existing' },
            { runId: 'second-run', agentId: 'second-existing' }
        ]
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${EXECUTE_ROUTE}&controlRunId=first-run`);
    await page.getByRole('button', { name: 'Add browser agents' }).click();
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();
    await expect(page.locator('[data-execute-action-runway]').getByRole('status'))
        .toContainText('0 of 3 browser agents ready');

    await chooseControlRun(page, 'second-run');
    await expect(
        page.locator('[data-execute-action-runway]')
            .getByRole('button', { name: 'Resolve 1 target' })
    ).toBeVisible();
});

test('allows manual target adjustment after the launched cohort is selected', async ({ context, page }) => {
    await installAgentLaunchControl(context, Date.now);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(EXECUTE_ROUTE);
    await page.getByLabel('Control run ID for new agents').fill('adjust-run');
    await page.getByLabel('Agent ID prefix').fill('adjust-agent');
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();
    await expect(page.locator('[data-execute-targets]')).toContainText('3 selected');

    const firstTarget = page.locator('[data-execute-target]').first();
    await firstTarget.getByRole('checkbox').uncheck();
    await expect(page.locator('[data-execute-targets]')).toContainText('2 selected');
    await expect(
        page.locator('[data-execute-action-runway]')
            .getByRole('button', { name: 'Resolve 2 targets' })
    ).toBeVisible();
});

test('explains popup blocking without minting and keeps copy-link fallback usable', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now, {
        registerOnToken: false
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => {
        Object.defineProperty(window, 'open', {
            configurable: true,
            value: () => null
        });
    });
    await page.goto(EXECUTE_ROUTE);

    await page.getByLabel('Control run ID for new agents').fill('blocked-run');
    await page.getByLabel('Agent ID prefix').fill('blocked-agent');
    await page.getByLabel('Agent count').fill('3');
    await page.getByRole('button', { name: 'Open 3 browser agents' }).click();

    await expect(
        page.locator('[data-execute-agent-setup]').getByRole('status')
    ).toContainText(
        'Your browser blocked all 3 agent tabs. Copy the launch links instead.'
    );
    const copyLinks = page.getByRole('button', { name: 'Copy 3 launch links' });
    await expect(copyLinks).toBeEnabled();
    await expect(copyLinks).toBeFocused();
    expect(control.tokenRequests).toHaveLength(0);
    const individualLinks = page
        .getByRole('group', { name: 'Individual browser-agent launch links' })
        .getByRole('button', { name: /^Copy link for blocked-agent-/ });
    await expect(individualLinks).toHaveCount(3);
    await individualLinks.first().click();
    await expect(
        page.locator('[data-execute-agent-setup]').getByRole('status')
    ).toContainText('Copied 1 fresh, short-lived launch link.');
    expect(control.tokenRequests).toHaveLength(1);
    await page.getByRole('button', { name: 'Copy 3 launch links' }).click();
    await expect(
        page.locator('[data-execute-agent-setup]').getByRole('status')
    ).toContainText('Copied 3 fresh, short-lived launch links.');
    expect(control.tokenRequests).toHaveLength(4);
});

test('replaces an unopened copied cohort when the whole batch is copied again', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now, {
        registerOnToken: false
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(EXECUTE_ROUTE);
    await page.getByLabel('Control run ID for new agents').fill('recopy-run');
    await page.getByLabel('Agent ID prefix').fill('recopy-agent');

    const copyLinks = page.getByRole('button', { name: 'Copy 3 launch links' });
    await copyLinks.click();
    await expect.poll(() => control.tokenRequests.length).toBe(3);
    const firstAgentIds = control.tokenRequests.map((request) => request.agentId);

    await copyLinks.click();
    await expect.poll(() => control.tokenRequests.length).toBe(6);
    const replacementAgentIds = control.tokenRequests.slice(3)
        .map((request) => request.agentId);
    expect(replacementAgentIds).not.toEqual(firstAgentIds);

    for (const agentId of replacementAgentIds) {
        control.registerAgent('recopy-run', agentId);
    }
    await page.locator('[data-execute-action-runway]')
        .getByRole('button', { name: 'Refresh' }).click();

    await expect(page.locator('[data-execute-targets]')).toContainText('3 selected');
    await expect(
        page.locator('[data-execute-action-runway]')
            .getByRole('button', { name: 'Resolve 3 targets' })
    ).toBeVisible();
    await expect(page.locator('[data-execute-action-runway]'))
        .not.toContainText('3 of 6 browser agents ready');
});

test('mints only reserved tabs and keeps each partially blocked identity copyable', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => {
        const nativeOpen = window.open.bind(window);
        let callCount = 0;
        Object.defineProperty(window, 'open', {
            configurable: true,
            value: (...args: Parameters<typeof window.open>) => {
                callCount += 1;
                return callCount === 2 ? null : nativeOpen(...args);
            }
        });
    });
    await page.goto(EXECUTE_ROUTE);
    await page.getByLabel('Control run ID for new agents').fill('partial-run');
    await page.getByLabel('Agent ID prefix').fill('partial-agent');
    await page.getByLabel('Agent count').fill('3');

    const childPages: Page[] = [];
    context.on('page', (child) => {
        if (child !== page) {
            childPages.push(child);
        }
    });
    await page.getByRole('button', { name: 'Open 3 browser agents' }).click();
    await expect.poll(() => childPages.length).toBe(2);
    await expect(
        page.locator('[data-execute-agent-setup]').getByRole('status')
    ).toContainText('2 launched browser agents are ready and selected as targets.');
    expect(control.tokenRequests).toHaveLength(2);

    const blockedFallback = page.getByRole('group', {
        name: 'Popup-blocked browser-agent launch links'
    });
    const copyBlocked = blockedFallback.getByRole('button', {
        name: /^Copy link for partial-agent-/
    });
    await expect(copyBlocked).toHaveCount(1);
    await copyBlocked.click();
    await expect.poll(() => control.tokenRequests.length).toBe(3);
    await expect(
        page.locator('[data-execute-agent-setup]').getByRole('status')
    ).toContainText('3 launched browser agents are ready and selected as targets.');
    for (const child of childPages) {
        await child.close();
    }
});

test('removes a reserved tab closed during preparation from registration gating', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now, {
        holdTokenResponses: true,
        registerOnToken: false
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(EXECUTE_ROUTE);
    await page.getByLabel('Control run ID for new agents').fill('closed-tab-run');
    await page.getByLabel('Agent ID prefix').fill('closed-tab-agent');

    const agentIds = await page
        .getByRole('group', { name: 'Individual browser-agent launch links' })
        .locator('code')
        .allTextContents();
    const childPages: Page[] = [];
    context.on('page', (child) => {
        if (child !== page) {
            childPages.push(child);
        }
    });
    await page.getByRole('button', { name: 'Open 3 browser agents' }).click();
    await expect.poll(() => childPages.length).toBe(3);
    await expect.poll(() => control.tokenRequests.length).toBe(3);

    await childPages[1].close();
    control.releaseTokenResponses();
    await expect(page.locator('[data-execute-agent-setup]').getByRole('status'))
        .toContainText('Opened 2 browser agent tabs. 1 popup was blocked or closed.');
    await expect(
        page.getByRole('group', {
            name: 'Popup-blocked browser-agent launch links'
        }).getByRole('button', {
            name: `Copy link for ${agentIds[1]}`
        })
    ).toBeVisible();

    for (const agentId of agentIds.filter((_, index) => index !== 1)) {
        control.registerAgent('closed-tab-run', agentId);
    }
    await page.locator('[data-execute-action-runway]')
        .getByRole('button', { name: 'Refresh' }).click();
    await expect(page.locator('[data-execute-targets]')).toContainText('2 selected');
    await expect(
        page.locator('[data-execute-action-runway]')
            .getByRole('button', { name: 'Resolve 2 targets' })
    ).toBeVisible();

    for (const child of childPages) {
        if (!child.isClosed()) {
            await child.close();
        }
    }
});

test('gates missing launch identity and browser-rallar authentication in the visible setup', async ({ context, page }) => {
    const control = await installAgentLaunchControl(context, Date.now);
    await page.goto(EXECUTE_ROUTE);

    const setup = page.locator('[data-execute-agent-setup]');
    await page.getByLabel('Control run ID for new agents').fill('');
    await expect(setup.getByRole('alert')).toHaveText(
        'Enter a control run ID before launching agents.'
    );
    await expect(setup.getByRole('button', { name: 'Open 3 browser agents' }))
        .toBeDisabled();

    await page.getByLabel('Control run ID for new agents').fill('gated-run');
    await page.getByLabel('Agent ID prefix').fill('');
    await expect(setup.getByRole('alert')).toHaveText(
        'Enter an agent ID prefix before launching agents.'
    );

    await page.goto(EXECUTE_ROUTE.replace('provider=simulated', 'provider=browser-rallar'));
    await expect(page.getByRole('heading', { name: 'Rallar Server Login' }))
        .toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(control.tokenRequests).toHaveLength(0);
});

interface AgentLaunchIdentity {
    readonly runId: string;
    readonly agentId: string;
}

interface AgentLaunchControlOptions {
    readonly registerOnToken?: boolean;
    readonly holdTokenResponses?: boolean;
    readonly initialAgents?: readonly AgentLaunchIdentity[];
}

interface AgentLaunchControlFixture {
    readonly tokenRequests: readonly AgentLaunchIdentity[];
    registerAgent(runId: string, agentId: string): void;
    releaseTokenResponses(): void;
}

async function installAgentLaunchControl(
    context: BrowserContext,
    nowMs: () => number,
    options: AgentLaunchControlOptions = {}
): Promise<AgentLaunchControlFixture> {
    const agents = new Map<string, ControlAgentSnapshot>();
    for (const agent of options.initialAgents ?? []) {
        agents.set(agent.agentId, connectedAgent(agent.runId, agent.agentId, nowMs()));
    }
    const tokenRequests: AgentLaunchIdentity[] = [];
    let releaseTokenResponses: () => void = () => undefined;
    const tokenResponseGate = options.holdTokenResponses
        ? new Promise<void>((resolve) => {
            releaseTokenResponses = resolve;
        })
        : undefined;
    await context.route(CONTROL_ROUTE, (route) =>
        fulfillAgentLaunchControlRequest(route, {
            agents,
            tokenRequests,
            tokenResponseGate,
            registerOnToken: options.registerOnToken !== false,
            nowMs
        }));
    return {
        tokenRequests,
        registerAgent: (runId: string, agentId: string) => {
            agents.set(agentId, connectedAgent(runId, agentId, nowMs()));
        },
        releaseTokenResponses
    };
}

interface AgentLaunchControlRouteState {
    readonly agents: Map<string, ControlAgentSnapshot>;
    readonly tokenRequests: AgentLaunchIdentity[];
    readonly tokenResponseGate: Promise<void> | undefined;
    readonly registerOnToken: boolean;
    readonly nowMs: () => number;
}

async function fulfillAgentLaunchControlRequest(route: Route, control: AgentLaunchControlRouteState): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const tokenMatch = url.pathname.match(
        /^\/runs\/([^/]+)\/agents\/([^/]+)\/tokens$/
    );
    if (request.method() === 'POST' && tokenMatch) {
        const runId = decodeURIComponent(tokenMatch[1]);
        const agentId = decodeURIComponent(tokenMatch[2]);
        control.tokenRequests.push({ runId, agentId });
        await control.tokenResponseGate;
        if (control.registerOnToken) {
            control.agents.set(agentId, connectedAgent(runId, agentId, control.nowMs()));
        }
        await fulfillJson(route, {
            runId,
            agentId,
            token: `secret-${agentId}`,
            issuedAtEpochMs: control.nowMs(),
            expiresAtEpochMs: control.nowMs() + 60_000
        }, 201);
        return;
    }
    if (request.method() === 'GET' && url.pathname === '/runs') {
        await fulfillJson(route, {
            runs: computeAgentLaunchRuns(Array.from(control.agents.values()), control.nowMs()),
            distributedRuns: []
        });
        return;
    }
    const detailMatch = url.pathname.match(/^\/runs\/([^/]+)$/);
    if (request.method() === 'GET' && detailMatch) {
        const runId = decodeURIComponent(detailMatch[1]);
        const run = computeAgentLaunchRuns(Array.from(control.agents.values()), control.nowMs()).find((candidate) =>
            candidate.runId === runId
        );
        await fulfillJson(
            route,
            run ?? { error: 'Control run not found.' },
            run ? 200 : 404
        );
        return;
    }
    await fulfillJson(route, { error: 'Not found.' }, 404);
}

async function chooseControlRun(page: Page, runId: string): Promise<void> {
    const group = page.locator('[data-execute-targets]')
        .getByRole('group', { name: 'Control run' });
    const trigger = group.getByRole('button', { name: /^Control run(?:\s|$)/u });
    await trigger.click();
    const search = group.getByRole('combobox', { name: 'Search Control run' });
    await search.fill(runId);
    const popup = group.locator('[data-searchable-listbox-popup]');
    await expect(popup).toHaveAttribute('aria-busy', 'false');
    const option = group.getByRole('option').filter({ hasText: runId });
    await expect(option).toHaveAttribute('data-option-key', runId);
    const optionId = await option.getAttribute('id');
    if (optionId === null) {
        throw new Error(`Expected control run option ${runId} to have an id.`);
    }
    await expect(search).toHaveAttribute('aria-activedescendant', optionId);
    await search.press('Enter');
}

function computeAgentLaunchRuns(
    agents: readonly ControlAgentSnapshot[],
    now: number
): ControlRunSnapshot[] {
    const byRun = new Map<string, ControlAgentSnapshot[]>();
    for (const agent of agents) {
        const rows = byRun.get(agent.runId) ?? [];
        rows.push(agent);
        byRun.set(agent.runId, rows);
    }
    return [...byRun].map(([runId, rows]) => ({
        runId,
        createdAtEpochMs: now - 1_000,
        updatedAtEpochMs: now,
        agents: rows,
        commands: [],
        results: [],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    }));
}

function connectedAgent(runId: string, agentId: string, now: number): ControlAgentSnapshot {
    return {
        runId,
        agentId,
        connected: true,
        registeredAtEpochMs: now,
        lastSeenAtEpochMs: now,
        lastHeartbeatAtEpochMs: now,
        status: 'connected',
        identity: {
            principalId: agentId,
            sessionId: `${agentId}-session`,
            applicationId: 'rallar-server',
            workspaceId: 'default',
            groupId: 'execute-live-group',
            providerMode: 'simulated',
            browserName: 'chromium',
            sessionLabel: `${agentId}:${agentId}-session`,
            updatedAtEpochMs: now
        },
        connectionSequence: 1,
        reconnectCount: 0,
        receivedResultCount: 0,
        receivedEventCount: 0,
        completedCommandIds: [],
        resumeCompletedCommandIds: []
    };
}

interface ControlErrorResponse {
    readonly error: string;
}

async function fulfillJson(
    route: Route,
    body: ControlRunToken | ControlRunSnapshot | ControlServerSnapshot | ControlErrorResponse,
    status = 200
): Promise<void> {
    await route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(body)
    });
}
