import { expect, test, type Locator, type Page } from '@playwright/test';

const RUNNER_URL = '/?provider=simulated&workspace=black-box-runner&tab=recipes' +
    '&applicationId=rallar-server&workspaceId=default&roomId=bb-group';

test('keeps the Run ID a person is typing when the control server answers', async ({ page }) => {
    const controlServer = await routeControlServer(page, ['earlier-run']);
    controlServer.hold('/runs');
    await page.goto(RUNNER_URL);

    await runIdField(page).selectText();
    controlServer.release('/runs');
    await expect(page.getByLabel('Runner Readiness')).toContainText('Control server reachable');
    await page.keyboard.insertText('my-run');

    await expect(runIdField(page)).toHaveValue('my-run');
});

test('keeps the Run ID field when a person looks at another window before typing', async ({ page }) => {
    const controlServer = await routeControlServer(page, ['earlier-run']);
    controlServer.hold('/runs');
    await page.goto(RUNNER_URL);

    await runIdField(page).selectText();
    // What the browser sends when its window loses the focus: the field stays the active element.
    await runIdField(page).dispatchEvent('focusout');
    controlServer.release('/runs');
    await expect(page.getByLabel('Runner Readiness')).toContainText('Control server reachable');
    await page.keyboard.insertText('my-run');

    await expect(runIdField(page)).toHaveValue('my-run');
});

for (const typedRunId of ['my-run', '']) {
    test(`shows no agents of another run after typing "${typedRunId}" while that run is read`, async ({ page }) => {
        const controlServer = await routeControlServer(page, ['earlier-run']);
        controlServer.hold('/runs/earlier-run');
        await page.goto(RUNNER_URL);
        await expect(runIdField(page)).toHaveValue('earlier-run');

        await runIdField(page).fill(typedRunId);
        await runIdField(page).blur();
        controlServer.release('/runs/earlier-run');

        await expect(refreshButton(page)).toBeEnabled();
        await expect(page.getByLabel('Connect Agents')).toContainText('No agents connected.');
    });
}

test('keeps a typed Run ID that the control server does not know yet on Refresh', async ({ page }) => {
    await routeControlServer(page, ['earlier-run']);
    await page.goto(RUNNER_URL);
    await expect(runIdField(page)).toHaveValue('earlier-run');

    await runIdField(page).fill('my-run');
    await refresh(page);

    await expect(runIdField(page)).toHaveValue('my-run');
    await expect(page.getByLabel('Connect Agents')).toContainText('No agents connected.');
});

test('follows the control server again on Refresh after a person left the field unchanged or empty', async ({ page }) => {
    const controlServer = await routeControlServer(page, ['earlier-run']);
    controlServer.hold('/runs');
    await page.goto(RUNNER_URL);

    await runIdField(page).focus();
    controlServer.release('/runs');
    await refresh(page);
    await expect(runIdField(page)).toHaveValue('earlier-run');

    await runIdField(page).fill('');
    await refresh(page);
    await expect(runIdField(page)).toHaveValue('earlier-run');
    await expect(page.getByLabel('Connect Agents')).toContainText('1 connected.');
});

test('starts a launch on the run that was chosen at the click', async ({ page }) => {
    const controlServer = await routeControlServer(page, ['earlier-run', 'other-run']);
    await page.goto(RUNNER_URL);
    await expect(runIdField(page)).toHaveValue('earlier-run');
    await page.getByLabel(/^Control Token/u).fill('test-token');
    await runIdField(page).focus();
    const launch = page.locator('#panel-recipes').getByRole('button', { name: 'Run on connected agents' }).first();
    await page.getByLabel('Search Recipes').fill('composite');
    await page.locator('#panel-recipes').getByRole('button', { name: /Composite Evidence/ }).first().click();

    controlServer.hold('/runs');
    const created = page.waitForRequest((request) =>
        request.method() === 'POST' && new URL(request.url()).pathname === '/distributed-runs'
    );
    await launch.click();
    await runIdField(page).fill('other-run');
    controlServer.release('/runs');

    expect((await created).postDataJSON()).toMatchObject({ manifest: { controlRunId: 'earlier-run' } });
    await expect(runIdField(page)).toHaveValue('other-run');
    await expect(page.getByLabel('Connect Agents')).toContainText('No agents connected.');
});

function runIdField(page: Page): Locator {
    return page.getByLabel('Connect Agents').getByLabel('Run ID');
}

function refreshButton(page: Page): Locator {
    return page.getByLabel('Runner Readiness').getByRole('button', { name: 'Refresh' });
}

async function refresh(page: Page): Promise<void> {
    await refreshButton(page).click();
    await expect(refreshButton(page)).toBeEnabled();
}

interface RoutedControlServer {
    /** Requests for this path wait until it is released. */
    hold(pathname: string): void;
    release(pathname: string): void;
}

/** A control server that knows these runs, each with one connected agent. */
async function routeControlServer(page: Page, runIds: readonly string[]): Promise<RoutedControlServer> {
    const heldPaths = new Map<string, PromiseWithResolvers<void>>();
    const runs = runIds.map((runId) => toRunWithOneAgent(runId, Date.now()));
    await page.route(/^http:\/\/(localhost|127\.0\.0\.1):5180\//u, async (route) => {
        const { pathname } = new URL(route.request().url());
        await heldPaths.get(pathname)?.promise;
        const run = runs.find((candidate) => pathname === `/runs/${candidate.runId}`);
        await route.fulfill({ json: pathname === '/runs' ? { runs } : run ?? {} });
    });
    return {
        hold: (pathname) => {
            heldPaths.set(pathname, Promise.withResolvers<void>());
        },
        release: (pathname) => {
            heldPaths.get(pathname)?.resolve();
            heldPaths.delete(pathname);
        }
    };
}

function toRunWithOneAgent(runId: string, nowEpochMs: number) {
    const agentId = `agent-of-${runId}`;
    return {
        runId,
        createdAtEpochMs: nowEpochMs,
        updatedAtEpochMs: nowEpochMs,
        agents: [{
            runId,
            agentId,
            connected: true,
            lastSeenAtEpochMs: nowEpochMs,
            lastHeartbeatAtEpochMs: nowEpochMs,
            status: 'running',
            connectionSequence: 1,
            reconnectCount: 0,
            receivedResultCount: 0,
            receivedEventCount: 0,
            completedCommandIds: [],
            resumeCompletedCommandIds: [],
            identity: {
                applicationId: 'rallar-server',
                workspaceId: 'default',
                groupId: 'bb-group',
                principalId: 'alice-client',
                sessionId: `session-of-${agentId}`,
                username: 'alice',
                capabilities: { crdt: { supported: true, transports: ['local', 'server'] } }
            }
        }],
        commands: [],
        results: [],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    };
}
