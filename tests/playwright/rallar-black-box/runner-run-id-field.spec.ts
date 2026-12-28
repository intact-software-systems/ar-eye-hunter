import { expect, test, type Page } from '@playwright/test';

const EARLIER_RUN_ID = 'earlier-run-of-somebody-else';
const RUNNER_URL = '/?provider=simulated&workspace=black-box-runner&tab=recipes&roomId=bb-group';

test('keeps the Run ID a person is typing when the control server answers', async ({ page }) => {
    const controlServer = await routeControlServerWithEarlierRun(page);
    await page.goto(RUNNER_URL);
    const runId = page.getByLabel('Connect Agents').getByLabel('Run ID');

    await runId.selectText();
    controlServer.answer();
    await expect(page.getByLabel('Runner Readiness')).toContainText('Control server reachable');
    await page.keyboard.insertText('my-run');

    await expect(runId).toHaveValue('my-run');
});

test('keeps a typed Run ID that the control server does not know yet on Refresh', async ({ page }) => {
    const controlServer = await routeControlServerWithEarlierRun(page);
    controlServer.answer();
    await page.goto(RUNNER_URL);
    const runId = page.getByLabel('Connect Agents').getByLabel('Run ID');
    await expect(runId).toHaveValue(EARLIER_RUN_ID);

    await runId.fill('my-run');
    const refresh = page.getByLabel('Runner Readiness').getByRole('button', { name: 'Refresh' });
    await refresh.click();
    await expect(refresh).toBeEnabled();

    await expect(runId).toHaveValue('my-run');
    await expect(page.getByLabel('Connect Agents')).toContainText('No agents connected.');
});

/** The control server knows one run with one connected agent. It answers once the test lets it. */
async function routeControlServerWithEarlierRun(page: Page): Promise<Readonly<{ answer(): void; }>> {
    const { promise: mayAnswer, resolve: answer } = Promise.withResolvers<void>();
    const run = toEarlierRun(Date.now());
    await page.route(/^http:\/\/(localhost|127\.0\.0\.1):5180\//u, async (route) => {
        await mayAnswer;
        const isRunList = new URL(route.request().url()).pathname === '/runs';
        await route.fulfill({ json: isRunList ? { runs: [run] } : run });
    });
    return { answer };
}

function toEarlierRun(nowEpochMs: number) {
    return {
        runId: EARLIER_RUN_ID,
        createdAtEpochMs: nowEpochMs,
        updatedAtEpochMs: nowEpochMs,
        agents: [{
            runId: EARLIER_RUN_ID,
            agentId: 'earlier-agent',
            connected: true,
            lastSeenAtEpochMs: nowEpochMs,
            lastHeartbeatAtEpochMs: nowEpochMs,
            status: 'running',
            connectionSequence: 1,
            reconnectCount: 0,
            receivedResultCount: 0,
            receivedEventCount: 0,
            completedCommandIds: [],
            resumeCompletedCommandIds: []
        }],
        commands: [],
        results: [],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    };
}
