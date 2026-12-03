import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { RallarApiClientConfig } from '@shared-web/browser/api-client-config.ts';
import type { RallarWsMessageLane } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { RallarDefaults, RallarStartOptions } from '@shared-web/browser/rallar-connection-facade.ts';
import type { BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import { createInitialALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createGroupSnapshotFixture } from '../../../packages/tests/shared-web/authoritative-group-fixtures.ts';
import { NO_DECLARATIONS } from '../../../packages/tests/shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { createTuneArtifactEnvelope } from './recipe-console-tune-artifacts.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARTIFACT_FIXTURE_DIR = path.join(
    REPO_ROOT,
    'packages/shared-test/black-box-runner/fixtures/schema/v1/artifact-bundle'
);

type RunnerSurfaceTab =
    | 'manual-rallar'
    | 'local-workbench'
    | 'run-manager'
    | 'distributed-recipes'
    | 'shared-test'
    | 'flow-builder';

const RUNNER_SURFACE_TARGETS: Readonly<
    Record<RunnerSurfaceTab, Readonly<{ visibleTab: string; surfaceButton?: string; }>>
> = {
    'manual-rallar': { visibleTab: 'Advanced', surfaceButton: 'Manual Rallar' },
    'local-workbench': { visibleTab: 'Advanced', surfaceButton: 'Local Workbench' },
    'run-manager': { visibleTab: 'Advanced', surfaceButton: 'Run Manager' },
    'distributed-recipes': { visibleTab: 'Advanced', surfaceButton: 'Distributed Recipes' },
    'shared-test': { visibleTab: 'Advanced', surfaceButton: 'Shared Test' },
    'flow-builder': { visibleTab: 'Builder' }
};

function toExplicitDistributedManifest(fields: object): object {
    return {
        schemaVersion: 1,
        variables: {},
        roleAssignments: [],
        ackTimeoutMs: 30_000,
        barrier: { enabled: false },
        startMode: 'manual',
        groupAssertions: [],
        metadata: {},
        ...fields
    };
}

async function openRunnerSurface(page: Page, tab: RunnerSurfaceTab): Promise<void> {
    const target = RUNNER_SURFACE_TARGETS[tab];
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByRole('tab', { name: target.visibleTab, exact: true }).click();
    await expect(page.getByRole('tab', { name: target.visibleTab, exact: true }))
        .toHaveAttribute('aria-selected', 'true');
    if (target.surfaceButton) {
        await page.locator('#panel-advanced')
            .getByRole('button', { name: target.surfaceButton, exact: true })
            .click();
    }
    await expect(page.locator(`#panel-${tab}`)).toBeVisible();
}

test('moves legacy tab focus with roving keys and recovers it after panel navigation', async ({ page }) => {
    await page.goto('/?provider=simulated&workspace=black-box-runner&tab=recipes');

    const recipes = page.getByRole('tab', { name: 'Recipes', exact: true });
    const runs = page.getByRole('tab', { name: 'Runs', exact: true });
    const eventStream = page.getByRole('tab', { name: 'Event Stream', exact: true });
    const advanced = page.getByRole('tab', { name: 'Advanced', exact: true });
    await recipes.focus();

    await page.keyboard.press('ArrowRight');
    await expect(runs).toHaveAttribute('aria-selected', 'true');
    await expect(runs).toBeFocused();
    await expect(page.locator('#panel-runs')).toBeVisible();

    await page.keyboard.press('Home');
    await expect(recipes).toHaveAttribute('aria-selected', 'true');
    await expect(recipes).toBeFocused();
    await expect(page.locator('#panel-recipes')).toBeVisible();

    await page.keyboard.press('End');
    await expect(advanced).toHaveAttribute('aria-selected', 'true');
    await expect(advanced).toBeFocused();
    await expect(page.locator('#panel-advanced')).toBeVisible();

    await page.keyboard.press('ArrowLeft');
    await expect(eventStream).toHaveAttribute('aria-selected', 'true');
    await expect(eventStream).toBeFocused();
    await expect(page.locator('#panel-event-stream')).toBeVisible();

    await recipes.click();
    const openAdvanced = page.locator('#panel-recipes')
        .getByRole('button', { name: 'Open Advanced', exact: true });
    await expect(openAdvanced).toBeVisible();
    await openAdvanced.click();
    await expect(openAdvanced).toHaveCount(0);
    await expect(advanced).toHaveAttribute('aria-selected', 'true');
    await expect(advanced).toBeFocused();
    await expect(page.locator('#panel-advanced')).toBeVisible();
});

test('imports CI artifact files through the Runs panel and renders their analysis', async ({
    page
}, testInfo) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    const artifact = createTuneArtifactEnvelope();
    const artifactDirectory = testInfo.outputPath('distributed-artifact');
    await mkdir(artifactDirectory, { recursive: true });
    await Promise.all(
        Object.entries(artifact.files ?? {}).map(([name, contents]) =>
            writeFile(path.join(artifactDirectory, name), contents)
        )
    );
    await page.goto('/?provider=simulated&experience=legacy&tab=runs');

    const runsPanel = page.locator('#panel-runs');
    const fileInput = runsPanel.getByLabel('Import CI artifact');
    await fileInput.setInputFiles(artifactDirectory);

    const analysis = runsPanel.locator('.imported-distributed-artifact-analysis');
    await expect(analysis.getByRole('heading', {
        name: 'Imported CI artifact analysis'
    })).toBeVisible();
    await expect(analysis).toContainText('Required files');
    await expect(analysis).toContainText('Selected files');
    await expect(analysis).toContainText('Evidence Quality');
    await expect(analysis).toContainText('Performance Health');
    await expect(analysis).toContainText('Frame disposition');
    const selectedRun = runsPanel
        .locator('label.field')
        .filter({ hasText: 'Distributed Run' })
        .locator('select');
    await expect(selectedRun).toHaveValue(artifact.distributedRunId);
    await expect.poll(() => pageErrors.map((error) => error.message)).toEqual([]);
});

test('recovers tab focus when a retained legacy panel becomes hidden', async ({ page }) => {
    await page.goto('/?provider=simulated&workspace=rallar&tab=quick-test');

    const quickPanel = page.locator('#panel-quick-test');
    const quickControl = quickPanel.getByRole('button', {
        includeHidden: true,
        name: 'Hide Quick Test Info',
        exact: true
    });
    await quickControl.focus();
    await expect(quickControl).toBeFocused();
    await page.evaluate(() => {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', 'auth');
        window.history.pushState({}, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await expect(quickControl).toHaveCount(1);
    await expect(quickPanel).toBeHidden();
    const auth = page.getByRole('tab', { name: 'Auth', exact: true });
    await expect(auth).toHaveAttribute('aria-selected', 'true');
    await expect(auth).toBeFocused();
    await expect(page.locator('#panel-auth')).toBeVisible();
});

test('opens a tab from the URL and updates tab state in the address bar', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=rtc-diagnostics');

    await expect(page.getByRole('tab', { name: 'RTC Diagnostics' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await expect(page.locator('#panel-rtc-diagnostics')).toBeVisible();
    const modeSwitch = page.getByLabel('Rallar workspace mode');
    await expect(modeSwitch.getByRole('button', { name: /Rallar Direct live/ })).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    await expect(page.getByRole('tab', { name: 'Local Workbench' })).toHaveCount(0);
    const trace = page.locator('[aria-label="Rallar browser trace"]');
    await expect(trace).toContainText('Rallar mode');
    await expect(page.locator('.rallar-trace-summary')).toBeHidden();
    await trace.getByRole('button', { name: 'Show Rallar Browser Trace' }).click();
    await expect(trace).toContainText('Source: Live Rallar events');
    await expect(trace).toContainText('No Rallar browser events');
    await expect(trace).toContainText('Signal WS: not observed');
    await expect(trace).toContainText('RTC: not observed');
    const directPanel = page.getByLabel('Direct Rallar operation boundary');
    await expect(directPanel).toContainText('Direct Rallar Operations');
    await expect(directPanel).toContainText('real backend required');
    await expect(directPanel).toContainText('Simulated provider cannot run direct facade actions');
    await expect(page.getByRole('button', { name: 'Replay Sample' })).toHaveCount(0);

    await trace.getByRole('button', { name: 'Event Stream' }).click();
    await expect(page).toHaveURL(/tab=event-stream/);
    await expect(page.locator('#panel-event-stream')).toBeVisible();

    await page.getByRole('tab', { name: 'Rallar Server' }).click();

    await expect(page).toHaveURL(/tab=rallar-server/);
    await expect(page.locator('#panel-rallar-server')).toBeVisible();

    await modeSwitch.getByRole('button', { name: /Rallar black-box-runner/ }).click();
    await expect(page).toHaveURL(/workspace=black-box-runner/);
    await expect(page.getByRole('tab', { name: 'Recipes', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await expect(directPanel).toHaveCount(0);
    await expect(trace).toContainText('black-box-runner mode');
    await expect(trace).toContainText('Source: Runner/control events');
    await page.getByRole('button', { name: 'Show details' }).click();
    await expect(page.getByRole('button', { name: 'Replay Sample' })).toBeVisible();
});

test('opens Quick Test as the default Rallar workspace screen', async ({ page }) => {
    await page.goto('/?provider=simulated&experience=legacy&roomId=bb-group');

    await expect(page.getByRole('tab', { name: 'Quick Test' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    const panel = page.getByLabel('Rallar Quick Test');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Provider');
    await expect(panel).toContainText('simulated');
    await expect(panel).toContainText('Group');
    await expect(panel).toContainText('bb-group');
    await expect(panel.getByLabel('Quick Test route')).toContainText('Group bb-group');
    await expect(panel.getByLabel('Quick Test route')).toContainText('room.manual.message / room.manual.message');
    await expect(panel.getByLabel('Payload JSON')).toHaveValue(/hello from quick Rallar test/);
    await expect(panel.getByRole('button', { name: 'Open runner mode' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Create and join group' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Subscribe WS', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Send WS JSON' })).toHaveCount(0);
    await expect(panel).toContainText('Quick Test requires provider=browser-rallar.');

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await expect(page.getByRole('tab', { name: 'Quick Test' })).toHaveCount(0);
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar Direct live/ })
        .click();
    await expect(page.getByRole('tab', { name: 'Quick Test' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await panel.getByRole('button', { name: 'Open runner mode' }).click();
    await expect(page.getByLabel('Runner mode boundary')).toContainText('Runner Workspace');
    await expect(page.getByRole('tab', { name: 'Recipes', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
    );
});

test('opens runner mode on Recipes and runs a local recipe from the launcher', async ({ page }) => {
    await page.goto('/?provider=simulated&workspace=black-box-runner&roomId=bb-group&runId=ui-recipes-empty-run');

    await expect(page.getByRole('tab', { name: 'Recipes', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    const panel = page.locator('#panel-recipes');
    await expect(panel).toBeVisible();
    await expect(panel.getByLabel('Runner Readiness')).toContainText('Runner Readiness');
    await expect(panel.getByLabel('Recipe catalog')).toContainText('Composite Evidence');
    await expect(panel.locator('.runner-inline-editor')).toHaveCount(0);
    await expect(panel.locator('.runner-recipe-detail')).toContainText('Composite Evidence');
    await panel.getByLabel('Search Recipes').fill('composite');
    await panel.getByRole('button', { name: /Composite Evidence/ }).first().click();
    await expect(panel.locator('.runner-recipe-detail')).toContainText('Composite Evidence');

    const localRunButton = panel.getByRole('button', { name: 'Run in this browser' }).first();
    const distributedRunButton = panel.getByRole('button', { name: 'Run on connected agents' }).first();
    await expect(localRunButton).toBeEnabled();
    await expect(distributedRunButton).toBeDisabled();
    await expect(panel).toContainText(
        /Distributed: (Control run missing|No agents connected|Control server offline)/
    );

    const agentSetup = panel.getByLabel('Connect Agents');
    await expect(agentSetup).toContainText('No agents connected');
    await agentSetup.getByLabel('Run ID').fill('ui-agent-run');
    await agentSetup.getByLabel('Agent Prefix').fill('ui-agent');
    await agentSetup.getByLabel('Agent Tabs').fill('1');
    await expect(agentSetup.getByLabel('Agent IDs')).toContainText(/ui-agent-/);
    const popupPromise = page.waitForEvent('popup');
    await agentSetup.getByRole('button', { name: 'Open agent tabs' }).click();
    const agentPage = await popupPromise;
    await agentPage.waitForURL(/mode=control/, { timeout: 10_000 });
    const agentUrl = new URL(agentPage.url());
    expect(agentUrl.searchParams.get('mode')).toBe('control');
    expect(agentUrl.searchParams.get('autoConnect')).toBe('1');
    expect(agentUrl.searchParams.get('runId')).toBe('ui-agent-run');
    expect(agentUrl.searchParams.get('agentId')).toMatch(/^ui-agent-/);
    expect(agentUrl.searchParams.get('roomId')).toBe('bb-group');
    await agentPage.close();
    await expect(agentSetup).toContainText(
        'Opened 1 agent tab with fresh one-time sessions.'
    );

    await panel.getByRole('button', { name: 'Open in editor' }).first().click();
    await expect(panel.locator('.runner-inline-editor')).toContainText('Recipe JSON');

    await localRunButton.click();
    await expect(panel.locator('.runner-launch-result')).toContainText(
        /finished|completed|passed/i,
        { timeout: 15_000 }
    );
    await expect(panel.getByLabel('Artifact summary')).toContainText('local replay');
    await expect(panel.locator('.runner-result-grid')).toContainText('Commands');

    await panel.getByRole('button', { name: 'Open Runs' }).click();
    await expect(page.getByRole('tab', { name: 'Runs' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await expect(page.locator('#panel-runs')).toContainText('Recent commands');

    await page.getByRole('tab', { name: 'Recipes', exact: true }).click();
    await page.locator('#panel-recipes').getByRole('button', { name: 'Open Advanced' }).click();
    await expect(page.getByRole('tab', { name: 'Advanced' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    const advancedPanel = page.locator('#panel-advanced');
    await expect(advancedPanel.getByRole('button', { name: 'Local Workbench' })).toBeVisible();
    await expect(advancedPanel.getByRole('button', { name: 'Distributed Recipes' })).toBeVisible();
});

test('opens fresh same-user agent tabs through the visible UI', async ({ page }) => {
    const operatorSession = {
        clientId: 'alice-client',
        accessToken: 'operator-token-value',
        username: 'alice',
        sessionId: 'operator-session',
        expiresAtEpochMs: Date.now() + 60_000
    };
    const issuedSessions = new Map<string, typeof operatorSession>();
    const context = page.context();

    await context.route('http://localhost:8080/api/auth/login/requests/*', async (route) => {
        expect(route.request().postDataJSON()).not.toHaveProperty('requestId');
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(operatorSession)
        });
    });
    await context.route('http://localhost:8080/api/auth/logout/requests/*', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ loggedOut: true })
        });
    });
    await context.route('http://localhost:8080/api/config', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                apiBaseUrl: 'http://localhost:8080',
                wsBaseUrl: 'ws://localhost:8080',
                endpoints: {
                    createWs: '/api/ws/{auth.sessionId}'
                },
                serverPeerId: 'server',
                rtcReplacedLayoutOverlapMs: 15_000,
                wsTopicPolicy: NO_DECLARATIONS
            })
        });
    });
    await context.route(
        'http://localhost:8080/api/auth/agent-session-tickets/requests/*',
        async (route) => {
            expect(route.request().headers().authorization).toBe(
                'Bearer operator-token-value'
            );
            const request = route.request().postDataJSON() as { agentIds?: readonly string[]; };
            expect(request).not.toHaveProperty('requestId');
            const tickets = (request.agentIds ?? []).map((agentId, index) => {
                const ticket = `agent-ticket-${index + 1}-secret-value`;
                const session = {
                    ...operatorSession,
                    accessToken: `agent-access-${index + 1}-secret-value`,
                    sessionId: `${agentId}-session`
                };
                issuedSessions.set(ticket, session);
                return {
                    agentId,
                    ticket,
                    sessionId: session.sessionId,
                    expiresAtEpochMs: Date.now() + 30_000
                };
            });
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ tickets })
            });
        }
    );
    await context.route(
        'http://localhost:8080/api/auth/agent-session-tickets/consume/requests/*',
        async (route) => {
            const request = route.request().postDataJSON() as { ticket?: string; };
            expect(request).not.toHaveProperty('requestId');
            const session = request.ticket
                ? issuedSessions.get(request.ticket)
                : undefined;
            if (!session || !request.ticket) {
                await route.fulfill({
                    status: 404,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        error: 'Agent session ticket is invalid or expired.'
                    })
                });
                return;
            }
            issuedSessions.delete(request.ticket);
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(session)
            });
        }
    );

    await page.goto(
        '/?provider=browser-rallar&workspace=black-box-runner&tab=recipes&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&roomId=bb-group'
    );
    await expect(page.getByRole('heading', { name: 'Rallar Server Login' })).toBeVisible();
    await page.getByLabel('API Base URL').fill('http://localhost:8080');
    await page.getByLabel('Username').fill('alice');
    await page.getByLabel('Password').fill('local-secret');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('.run-header')).toContainText('alice');

    const panel = page.locator('#panel-recipes');
    const agentSetup = panel.getByLabel('Connect Agents');
    await agentSetup.getByLabel('Run ID').fill('ui-agent-run');
    await agentSetup.getByLabel('Agent Prefix').fill('ui-agent');
    await agentSetup.getByLabel('Agent Tabs').fill('2');

    const agentPages: Page[] = [];
    const collectPopup = (popup: Page): void => {
        agentPages.push(popup);
    };
    page.on('popup', collectPopup);
    await agentSetup.getByRole('button', { name: 'Open agent tabs' }).click();
    await expect.poll(() => agentPages.length, { timeout: 10_000 }).toBe(2);
    page.off('popup', collectPopup);
    await Promise.all(agentPages.map(async (agentPage) => {
        await agentPage.waitForURL(/mode=control/, { timeout: 10_000 });
        await agentPage.waitForLoadState('domcontentloaded');
        await expect.poll(
            async () => await agentPage.evaluate(() => Boolean(sessionStorage.getItem('auth.session'))),
            { timeout: 10_000 }
        ).toBe(true);
    }));

    const popupStates = await Promise.all(agentPages.map(async (agentPage) =>
        await agentPage.evaluate(() => {
            const sessionRaw = sessionStorage.getItem('auth.session');
            const localRaw = localStorage.getItem('auth.session');
            return {
                href: window.location.href,
                hash: window.location.hash,
                session: sessionRaw ? JSON.parse(sessionRaw) as { username?: string; sessionId?: string; } : undefined,
                local: localRaw ? JSON.parse(localRaw) as { sessionId?: string; } : undefined
            };
        })
    ));
    const sessionIds = popupStates.map((state) => state.session?.sessionId);
    expect(new Set(sessionIds).size).toBe(2);
    for (const popupState of popupStates) {
        expect(popupState.session?.username).toBe('alice');
        expect(popupState.session?.sessionId).not.toBe(operatorSession.sessionId);
        expect(popupState.local?.sessionId).toBe(operatorSession.sessionId);
        expect(popupState.href).not.toContain('agent-ticket');
        expect(popupState.hash).toBe('');
    }

    const firstAgentPage = agentPages[0];
    await firstAgentPage.getByRole('button', { name: 'Show details' }).click();
    await firstAgentPage.getByRole('button', { name: 'Logout' }).click();
    await expect(
        firstAgentPage.getByRole('heading', { name: 'Rallar Server Login' })
    ).toBeVisible();
    await expect.poll(async () => await firstAgentPage.evaluate(() => Boolean(sessionStorage.getItem('auth.session'))))
        .toBe(false);

    await Promise.all(agentPages.map((agentPage) => agentPage.close()));
});

test('explains runner readiness failures before live recipe launch', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem(
            'auth.session',
            JSON.stringify({
                clientId: 'readiness-client',
                accessToken: 'readiness-secret-token',
                username: 'alice',
                sessionId: 'readiness-session',
                expiresAtEpochMs: Date.now() + 60_000
            })
        );
    });
    await page.route('http://localhost:8080/api/config', async (route) => {
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'offline for readiness test' })
        });
    });
    await page.route('http://127.0.0.1:5180/**', async (route) => {
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'control offline for readiness test' })
        });
    });
    await page.route('http://localhost:5180/**', async (route) => {
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'control offline for readiness test' })
        });
    });

    await page.goto(
        '/?provider=browser-rallar&workspace=black-box-runner&roomId=bb-group&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080'
    );

    const panel = page.locator('#panel-recipes');
    const readiness = panel.getByLabel('Runner Readiness');
    await expect(readiness).toContainText('API is offline');
    await expect(readiness).toContainText('Control server offline');
    await expect(panel.getByRole('button', { name: 'Run in this browser' }).first())
        .toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Run on connected agents' }).first())
        .toBeDisabled();
    await expect(panel.locator('.runner-quick-launch-reason')).toContainText('Local: API is offline');
});

test('warns when ICE returns no TURN servers without blocking recipe actions', async ({ page }) => {
    const now = Date.now();
    const run = {
        runId: 'turn-ready-run',
        createdAtEpochMs: now - 5_000,
        updatedAtEpochMs: now - 500,
        agents: [
            {
                runId: 'turn-ready-run',
                agentId: 'turn-agent-01',
                connected: true,
                lastSeenAtEpochMs: now - 200,
                lastHeartbeatAtEpochMs: now - 200,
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
                    sessionId: 'turn-agent-session',
                    username: 'alice',
                    capabilities: {
                        crdt: {
                            supported: true,
                            transports: ['local', 'server']
                        }
                    }
                }
            }
        ],
        commands: [],
        results: [],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    };

    await page.addInitScript(() => {
        localStorage.setItem(
            'auth.session',
            JSON.stringify({
                clientId: 'alice-client',
                accessToken: 'turn-secret-token',
                username: 'alice',
                sessionId: 'alice-session',
                expiresAtEpochMs: Date.now() + 60_000
            })
        );
    });
    await page.route('http://localhost:8080/api/config', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                apiBaseUrl: 'http://localhost:8080',
                wsBaseUrl: 'ws://localhost:8080',
                endpoints: {
                    createWs: '/api/ws/:id'
                },
                serverPeerId: 'server',
                rtcReplacedLayoutOverlapMs: 15_000,
                wsTopicPolicy: NO_DECLARATIONS
            })
        });
    });
    await page.route('http://localhost:8080/api/webrtc/ice', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                iceServers: [],
                expiresAtEpochMs: Date.now() + 300_000
            })
        });
    });
    await page.route('http://localhost:5180/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname === '/runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ runs: [run] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/turn-ready-run') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(run)
            });
            return;
        }
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true })
        });
    });

    await page.goto(
        '/?provider=browser-rallar&workspace=black-box-runner&roomId=bb-group&runId=turn-ready-run&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&applicationId=rallar-server&workspaceId=default'
    );

    const panel = page.locator('#panel-recipes');
    await panel.getByLabel('Search Recipes').fill('composite');
    await panel.getByRole('button', { name: /Composite Evidence/ }).first().click();
    const readiness = panel.getByLabel('Runner Readiness');
    await expect(readiness).toContainText('No TURN/STUN servers returned');
    await expect(readiness).toContainText('warning');
    await expect(panel.getByRole('button', { name: 'Run in this browser' }).first())
        .toBeEnabled();
    await expect(panel.getByRole('button', { name: 'Run on connected agents' }).first())
        .toBeEnabled();
});

test('does not poll control runs while direct Rallar tabs are active', async ({ page }) => {
    const controlRunRequests: string[] = [];
    await page.route('http://localhost:5180/runs**', async (route) => {
        controlRunRequests.push(route.request().url());
        await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'unexpected control run request' })
        });
    });

    await page.goto('/?provider=simulated&tab=quick-test');
    await expect(page.getByRole('tab', { name: 'Quick Test' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await expect(page.locator('#panel-quick-test')).toBeVisible();
    await page.waitForTimeout(300);

    expect(controlRunRequests).toEqual([]);
});

test('keeps Quick Test group stable after create subscribe and send', async ({ page }) => {
    await page.addInitScript<QuickTestInitScriptArg>(({ groupSnapshot, sentLifecycle }) => {
        const session = {
            clientId: 'alice-client',
            accessToken: 'secret-token-value',
            username: 'alice',
            sessionId: 'alice-session',
            expiresAtEpochMs: Date.now() + 60_000
        };
        localStorage.setItem('auth.session', JSON.stringify(session));
        (window as any).__quickCreateInputs = [];
        (window as any).__quickJoinInputs = [];
        (window as any).__quickSendInputs = [];
        (window as any).__rallarDirectFacade = {
            configure: () => undefined,
            setDefaults: () => undefined,
            defaults: () => ({}),
            status: () => 'connected',
            isConnected: () => true,
            session: () => session,
            auth: {
                restore: () => session
            },
            start: async () => ({ session, connected: true }),
            connect: async () => ({ status: 'connected' }),
            disconnect: async () => undefined,
            rooms: {
                current: () => undefined,
                list: () => [],
                create: async (input: Parameters<BrowserRallarRooms['create']>[0]) => {
                    (window as any).__quickCreateInputs.push(input);
                    const groupId = typeof input !== 'string' && typeof input.groupId === 'string'
                        ? input.groupId
                        : 'generated-server-group-id';
                    return {
                        ...groupSnapshot,
                        group: {
                            ...groupSnapshot.group,
                            groupId,
                            displayName: typeof input !== 'string' && typeof input.displayName === 'string'
                                ? input.displayName
                                : groupId
                        }
                    };
                },
                join: async (groupId: string) => {
                    (window as any).__quickJoinInputs.push(groupId);
                    return {
                        ...groupSnapshot,
                        group: {
                            ...groupSnapshot.group,
                            groupId,
                            displayName: groupId
                        }
                    };
                }
            },
            people: {
                list: () => []
            },
            messages: {
                ws: {
                    send: async (input: Parameters<RallarWsMessageLane['send']>[0]) => {
                        (window as any).__quickSendInputs.push(input);
                        return {
                            msgId: sentLifecycle.msgId,
                            typeId: sentLifecycle.typeId,
                            lifecycle: () => sentLifecycle,
                            onEvent: () => () => undefined,
                            wait: async () => ({ status: 'settled', lifecycle: sentLifecycle }),
                            cancel: () => undefined
                        };
                    },
                    onMessage: () => () => undefined
                }
            },
            ws: {
                status: () => ({ readyState: 'open', isOpen: true }),
                waitForOpen: async () => ({ status: 'open' })
            },
            rtc: {
                status: () => ({})
            },
            realtime: {
                health: () => ({ connected: true })
            }
        };
    }, {
        groupSnapshot: createGroupSnapshotFixture({
            applicationId: 'rallar-server',
            workspaceId: 'default',
            groupId: 'rallar',
            sessionIds: ['alice-session']
        }),
        sentLifecycle: createInitialALDeliveryLifecycle({
            msgId: 'quick-test-ws-message',
            typeId: 'room.quick-test.ws.send',
            ackMode: 'none',
            receiptAlgo: 'none',
            expiresAtMs: Date.now() + 60_000,
            submittedAtMs: Date.now()
        })
    });

    await page.goto(
        '/?provider=browser-rallar&experience=legacy&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&roomId=rallar'
    );

    const panel = page.getByLabel('Rallar Quick Test');
    const groupInput = panel.getByRole('textbox', { name: 'Group', exact: true });
    await expect(panel).toBeVisible();
    await expect(page.getByLabel('Global Room')).toHaveValue('rallar');
    await expect(groupInput).toHaveValue('rallar');

    await panel.getByRole('button', { name: 'Create and join group' }).click();
    await expect(page.getByLabel('Global Room')).toHaveValue('rallar');
    await expect(groupInput).toHaveValue('rallar');
    await expect.poll(async () => page.evaluate(() => (window as any).__quickCreateInputs.at(-1)))
        .toMatchObject({
            groupId: 'rallar',
            displayName: 'rallar'
        });

    await panel.getByRole('button', { name: 'Subscribe WS', exact: true }).click();
    await expect(page.getByLabel('Global Room')).toHaveValue('rallar');
    await expect.poll(async () => page.evaluate(() => (window as any).__quickJoinInputs.at(-1)))
        .toBe('rallar');

    await panel.getByRole('button', { name: 'Send WS JSON' }).click();
    await expect(page.getByLabel('Global Room')).toHaveValue('rallar');
    await expect.poll(async () => page.evaluate(() => (window as any).__quickSendInputs.at(-1)))
        .toMatchObject({
            roomId: 'rallar',
            groupId: 'rallar',
            contextId: 'rallar'
        });
});

test('surfaces direct RTC, Rallar Data, and Media tabs with real-backend guardrails', async ({ page }) => {
    await page.goto('/?provider=simulated&roomId=bb-group&tab=rtc-realtime');

    const rtcPanel = page.locator('#panel-rtc-realtime');
    await expect(page.getByRole('tab', { name: 'RTC/Realtimes' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await expect(rtcPanel).toContainText('realtime.sendJson');
    await expect(rtcPanel.getByRole('button', { name: 'Send realtime JSON' })).toBeDisabled();
    await expect(rtcPanel).toContainText('RTC/Realtimes requires provider=browser-rallar.');

    await page.getByRole('tab', { name: 'Rallar Data' }).click();
    const dataPanel = page.locator('#panel-rallar-data');
    await expect(dataPanel).toContainText('Rallar Data requires provider=browser-rallar.');
    await expect(dataPanel.getByLabel('Operation')).toHaveValue('open');
    await expect(dataPanel.getByRole('button', { name: 'Run data operation' })).toBeDisabled();

    await page.getByRole('tab', { name: 'Media' }).click();
    const mediaPanel = page.locator('#panel-media');
    await expect(mediaPanel).toContainText('Media console requires provider=browser-rallar.');
    await expect(mediaPanel.getByRole('button', { name: 'Attach local stream' })).toBeDisabled();
});

/** Playwright's serialized-argument type cannot unfold the full domain types. */
interface PageGroupSnapshot {
    readonly group: { readonly groupId: string; };
}

interface PageSentLifecycle {
    readonly msgId: string;
    readonly typeId: string;
}

interface QuickTestInitScriptArg {
    readonly groupSnapshot: PageGroupSnapshot;
    readonly sentLifecycle: PageSentLifecycle;
}

interface WsProbeScriptArg {
    readonly joinedGroupSnapshot: PageGroupSnapshot;
    readonly sentLifecycle: PageSentLifecycle;
}

/** The bulk enqueue body as far as this spec reads it: of the command, only its `kind`. */
interface ControlBulkEnqueueBody {
    readonly agentIds: readonly string[];
    readonly commandIdPrefix?: string;
    readonly command: Readonly<{ kind: string; }>;
}

function decodeControlBulkEnqueueBody(value: unknown): Either<string, ControlBulkEnqueueBody> {
    if (!isApiJsonObject(value) || !Array.isArray(value.agentIds) || !isApiJsonObject(value.command)) {
        return Either.ofLeft('The bulk enqueue body is not { agentIds, command }.');
    }
    const { agentIds, commandIdPrefix, command } = value;
    const kind = command.kind;
    if (!agentIds.every((agentId): agentId is string => typeof agentId === 'string') || typeof kind !== 'string') {
        return Either.ofLeft('The bulk enqueue body carries a non-string agent id or a command without a kind.');
    }
    if (commandIdPrefix !== undefined && typeof commandIdPrefix !== 'string') {
        return Either.ofLeft('The bulk enqueue body carries a non-string commandIdPrefix.');
    }
    return Either.ofRight({ agentIds, commandIdPrefix, command: { kind } });
}

interface QueuedDemoCommand {
    readonly envelope: Readonly<{
        kind: 'command';
        protocolVersion: 1;
        runId: string;
        agentId: string;
        commandId: string;
        command: Readonly<{ kind: string; }>;
    }>;
    readonly queuedAtEpochMs: number;
    readonly dispatchCount: number;
}

test('inspects control-server runs and enqueues a bulk command', async ({ page }) => {
    let run = {
        runId: 'demo-run',
        createdAtEpochMs: Date.now() - 5_000,
        updatedAtEpochMs: Date.now() - 1_000,
        agents: [
            {
                runId: 'demo-run',
                agentId: 'agent-a',
                connected: true,
                lastSeenAtEpochMs: Date.now() - 500,
                lastHeartbeatAtEpochMs: Date.now() - 500,
                status: 'running',
                connectionSequence: 1,
                reconnectCount: 0,
                receivedResultCount: 1,
                receivedEventCount: 2,
                completedCommandIds: ['stats-a'],
                resumeCompletedCommandIds: []
            },
            {
                runId: 'demo-run',
                agentId: 'agent-b',
                connected: true,
                lastSeenAtEpochMs: Date.now() - 700,
                lastHeartbeatAtEpochMs: Date.now() - 700,
                status: 'running',
                connectionSequence: 1,
                reconnectCount: 0,
                receivedResultCount: 0,
                receivedEventCount: 1,
                completedCommandIds: [],
                resumeCompletedCommandIds: []
            }
        ],
        commands: [] as QueuedDemoCommand[],
        results: [{
            kind: 'result',
            protocolVersion: 1,
            runId: 'demo-run',
            agentId: 'agent-a',
            commandId: 'stats-a',
            ok: true
        }],
        events: [{
            kind: 'diagnostic',
            protocolVersion: 1,
            runId: 'demo-run',
            agentId: 'agent-a',
            atEpochMs: Date.now() - 800,
            eventId: 'event-a',
            payload: { topic: 'rallar.bb.control.command_received' }
        }],
        stats: [],
        reports: [],
        heartbeats: []
    };
    let bulkBody: ControlBulkEnqueueBody | undefined;
    let resetCalled = false;

    await page.route('http://localhost:5180/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname === '/runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ runs: [run] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(run)
            });
            return;
        }
        if (request.method() === 'POST' && url.pathname === '/runs/demo-run/commands') {
            const body = decodeControlBulkEnqueueBody(await request.postDataJSON()).fold(
                (issue) => {
                    throw new Error(issue);
                },
                (decoded) => decoded
            );
            bulkBody = body;
            run = {
                ...run,
                updatedAtEpochMs: Date.now(),
                commands: body.agentIds.map((agentId) => ({
                    envelope: {
                        kind: 'command',
                        protocolVersion: 1,
                        runId: 'demo-run',
                        agentId,
                        commandId: `${body.commandIdPrefix}-${agentId}`,
                        command: body.command
                    },
                    queuedAtEpochMs: Date.now(),
                    dispatchCount: 0
                }))
            };
            await route.fulfill({
                status: 202,
                contentType: 'application/json',
                body: JSON.stringify({
                    accepted: true,
                    commands: run.commands.map((command) => command.envelope)
                })
            });
            return;
        }
        if (request.method() === 'POST' && url.pathname === '/runs/demo-run/reset') {
            resetCalled = true;
            run = {
                ...run,
                commands: [],
                results: [],
                events: [],
                stats: [],
                reports: [],
                heartbeats: []
            };
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ reset: true, run })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run/artifacts') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    artifactSchemaVersion: 1,
                    runId: 'demo-run',
                    generatedAtEpochMs: Date.now(),
                    files: {
                        'report.json': JSON.stringify({
                            schemaVersion: 1,
                            artifactSchemaVersion: 1,
                            summary: {
                                total: 1,
                                success: 1,
                                failure: 0
                            },
                            results: {},
                            resultsList: [{
                                resultKey: 'stats-a',
                                name: 'stats-a',
                                status: 'SUCCESS',
                                transport: 'control'
                            }],
                            outputs: {}
                        }),
                        'events.jsonl':
                            '{"kind":"step-result","name":"stats-a","status":"SUCCESS","transport":"control"}\n',
                        'failures.json': JSON.stringify({
                            summary: {
                                total: 1,
                                success: 1,
                                failure: 0
                            },
                            failures: [],
                            outputs: {}
                        }),
                        'metadata.json': JSON.stringify({
                            schemaVersion: 1,
                            artifactSchemaVersion: 1,
                            generatedAtEpochMs: Date.now(),
                            summary: {
                                total: 1,
                                success: 1,
                                failure: 0
                            }
                        })
                    }
                })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run/events.jsonl') {
            await route.fulfill({
                status: 200,
                contentType: 'application/x-ndjson',
                body: '{"kind":"step-result","name":"stats-a","status":"SUCCESS"}\n'
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run/results.jsonl') {
            await route.fulfill({
                status: 200,
                contentType: 'application/x-ndjson',
                body: '{"name":"stats-a","status":"SUCCESS"}\n'
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run/failure-bundle') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ failures: [] })
            });
            return;
        }
        await route.continue();
    });

    await page.goto('/?provider=simulated&tab=run-manager');

    const panel = page.locator('#panel-run-manager');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('demo-run');
    await expect(panel).toContainText('agent-a');
    await expect(panel).toContainText('agent-b');

    await panel.getByRole('button', { name: 'Enqueue Selected' }).click();
    await expect.poll(() => bulkBody?.agentIds.length).toBe(2);
    await expect(panel).toContainText('agent-a - health');
    await expect(panel).toContainText('agent-b - health');

    await panel.getByRole('button', { name: 'Reset Run' }).click();
    await expect.poll(() => resetCalled).toBe(true);
    await expect(panel).toContainText('No commands');

    await panel.getByRole('button', { name: 'Load Artifact' }).click();
    await expect(panel).toContainText('valid');
    await expect(panel).toContainText('stats-a');
});

test('run manager does not fetch default run when the control server has no runs', async ({ page }) => {
    const runDetailRequests: string[] = [];
    await page.route('http://localhost:5180/runs**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname === '/runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ runs: [] })
            });
            return;
        }

        runDetailRequests.push(request.url());
        await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Run not found.' })
        });
    });

    await page.goto('/?provider=simulated&tab=run-manager');

    const panel = page.locator('#panel-run-manager');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.metric').filter({ hasText: 'Runs' })).toContainText('0');
    await expect(panel.locator('.run-manager-toolbar select')).toHaveValue('');
    await expect.poll(() => runDetailRequests).toEqual([]);
});

test('keeps manual form and event filters mounted across tab changes', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=manual-rallar');

    const manualPanel = page.locator('#panel-manual-rallar');
    const groupInput = manualPanel.getByLabel('Group');
    await groupInput.fill('tab-persist-room');
    await manualPanel.getByRole('button', { name: 'Health' }).click();
    const manualHealthCommand = manualPanel
        .locator('.manual-command-links')
        .getByRole('button', { name: 'manual-health-1', exact: true });
    await expect(manualHealthCommand).toBeVisible();

    await page.getByRole('tab', { name: 'Event Stream' }).click();
    const eventPanel = page.locator('#panel-event-stream');
    await expect(eventPanel.getByLabel('Group')).toBeVisible();
    await expect(eventPanel.getByLabel('Peer')).toBeVisible();
    await expect(eventPanel.getByLabel('Selector')).toBeVisible();
    const messageFilter = eventPanel.getByRole('button', {
        name: 'message',
        exact: true
    });
    await messageFilter.click();
    await eventPanel.getByLabel('Window').selectOption('100');
    await expect(messageFilter).toHaveClass(/selected/);
    await expect(eventPanel.getByLabel('Window')).toHaveValue('100');
    await expect(eventPanel.locator('.focus-panel')).toContainText('manual-health-1');

    await openRunnerSurface(page, 'local-workbench');
    const localWorkbenchPanel = page.locator('#panel-local-workbench');
    const fixtureSelect = localWorkbenchPanel.getByLabel('Fixture');
    await fixtureSelect.selectOption('provider-parity');

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar Direct live/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await openRunnerSurface(page, 'manual-rallar');

    await expect(groupInput).toHaveValue('tab-persist-room');

    await page.getByRole('tab', { name: 'Event Stream' }).click();
    await expect(messageFilter).toHaveClass(/selected/);
    await expect(eventPanel.getByLabel('Window')).toHaveValue('100');
    await expect(eventPanel.locator('.focus-panel')).toContainText('manual-health-1');

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await openRunnerSurface(page, 'local-workbench');
    await expect(fixtureSelect).toHaveValue('provider-parity');
});

test('sends a Rallar Server REST request from the server tab', async ({ page }) => {
    await page.route('http://localhost:8080/api/config', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                apiBaseUrl: 'http://localhost:8080',
                wsBaseUrl: 'ws://localhost:8080',
                endpoints: {
                    createWs: '/api/auth/ws-ticket'
                },
                serverPeerId: 'server',
                groupId: 'server-group',
                clientId: 'server-client',
                sessionId: 'server-session'
            })
        });
    });

    await page.goto(
        '/?provider=simulated&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&tab=rallar-server'
    );

    const serverPanel = page.locator('#panel-rallar-server');
    await serverPanel.getByRole('button', { name: 'Send' }).click();

    await expect(serverPanel.locator('.rest-request-feedback')).toContainText('success');
    await expect(serverPanel.locator('.rest-request-feedback')).toContainText('GET success');
    await expect(serverPanel).toContainText('200 OK');
    await expect(serverPanel).toContainText('"apiBaseUrl": "http://localhost:8080"');
    await expect(serverPanel).toContainText('"kind": "http.request"');
    await serverPanel.getByRole('button', { name: 'Use group in Quick Test' }).click();
    await expect(page.getByLabel('Global Room')).toHaveValue('server-group');
    await serverPanel.getByRole('button', { name: 'Use client globally' }).click();
    await expect(page.getByLabel('Global Client')).toHaveValue('server-client');
    await serverPanel.getByRole('button', { name: 'Use session globally' }).click();
    await expect(page.getByLabel('Global Session')).toHaveValue('server-session');

    await page.getByRole('tab', { name: 'Rallar Trace' }).click();
    const tracePanel = page.locator('#panel-rallar-trace');
    await expect(tracePanel).toContainText('rallar.server.rest.request.completed');
    await expect(tracePanel).toContainText('"status": 200');
});

test('shows explicit failed feedback and expanded Rallar trace payload for REST errors', async ({ page }) => {
    await page.route('http://localhost:8080/api/config', async (route) => {
        await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
                error: 'complete failure message from server',
                detail: 'full diagnostic detail'
            })
        });
    });

    await page.goto(
        '/?provider=simulated&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&tab=rallar-server'
    );

    const serverPanel = page.locator('#panel-rallar-server');
    await serverPanel.getByRole('button', { name: 'Send' }).click();

    await expect(serverPanel.locator('.rest-request-feedback')).toContainText('failed');
    await expect(serverPanel.locator('.rest-request-feedback')).toContainText('500');
    await expect(serverPanel).toContainText('complete failure message from server');

    await page.getByRole('tab', { name: 'Rallar Trace' }).click();
    const tracePanel = page.locator('#panel-rallar-trace');
    await expect(tracePanel).toContainText('rallar.server.rest.request.failed');
    await expect(tracePanel).toContainText('HTTP 500');
    await expect(tracePanel).toContainText('complete failure message from server');
});

test('runs a Rallar Server REST collection with assertions and extraction', async ({ page }) => {
    await page.route('http://localhost:8080/api/config', async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'x-config-version': '7' },
            body: JSON.stringify({
                apiBaseUrl: 'http://localhost:8080',
                wsBaseUrl: 'ws://localhost:8080',
                serverPeerId: 'server'
            })
        });
    });

    await page.goto(
        '/?provider=simulated&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&tab=rallar-server'
    );

    const serverPanel = page.locator('#panel-rallar-server');
    await serverPanel.getByLabel('Variables JSON').fill(JSON.stringify(
        {
            configPath: '/api/config',
            expectedBase: 'http://localhost:8080'
        },
        null,
        2
    ));
    await serverPanel.getByLabel('Collection JSON').fill(JSON.stringify(
        {
            collectionId: 'config-collection',
            name: 'Config collection',
            steps: [{
                stepId: 'read-config',
                label: 'Read config',
                request: {
                    method: 'GET',
                    path: '{{configPath}}',
                    responseBodyMode: 'json',
                    attachAuth: false
                },
                expect: {
                    status: 200,
                    body: [{
                        path: '$.apiBaseUrl',
                        equals: '{{expectedBase}}'
                    }],
                    headers: [{
                        name: 'x-config-version',
                        equals: '7'
                    }]
                },
                extract: [{
                    name: 'observedWsBaseUrl',
                    path: '$.wsBaseUrl'
                }]
            }]
        },
        null,
        2
    ));

    await serverPanel.getByRole('button', { name: 'Run Collection' }).click();

    await expect(serverPanel).toContainText('Read config');
    await expect(serverPanel).toContainText('body $.apiBaseUrl equals');
    await expect(serverPanel).toContainText('header x-config-version equals');
    await expect(serverPanel.getByLabel('Variables JSON')).toHaveValue(/observedWsBaseUrl/);
    await expect(serverPanel.getByLabel('Variables JSON')).toHaveValue(/ws:\/\/localhost:8080/);
});

test('runs auth command-center actions with redacted session output', async ({ page }) => {
    await page.route('http://localhost:8080/api/auth/register/requests/*', async (route) => {
        expect(route.request().postDataJSON()).not.toHaveProperty('requestId');
        await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
                clientId: 'alice-client',
                username: 'alice',
                displayName: 'alice',
                registeredAtEpochMs: Date.now()
            })
        });
    });
    await page.route('http://localhost:8080/api/auth/login/requests/*', async (route) => {
        const body = route.request().postDataJSON() as { username?: string; password?: string; };
        expect(body).not.toHaveProperty('requestId');
        if (body.password?.includes('invalid')) {
            await route.fulfill({
                status: 401,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'invalid credentials' })
            });
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                clientId: 'alice-client',
                accessToken: 'secret-token-value',
                username: body.username ?? 'alice',
                sessionId: 'alice-session',
                expiresAtEpochMs: Date.now() + 60_000
            })
        });
    });
    await page.route('http://localhost:8080/api/auth/ws-ticket/requests/*', async (route) => {
        if (!route.request().headers().authorization) {
            await route.fulfill({
                status: 401,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'missing token' })
            });
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                ticket: 'secret-ticket-value',
                sessionId: 'alice-session',
                expiresAtEpochMs: Date.now() + 30_000
            })
        });
    });

    await page.goto(
        '/?provider=simulated&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&tab=auth'
    );

    const panel = page.locator('#panel-auth');
    await expect(page.getByRole('tab', { name: 'Auth' })).toHaveAttribute('aria-selected', 'true');
    await panel.getByLabel('Username').fill('alice');
    await panel.getByLabel('Password').fill('local-secret');
    await panel.getByRole('button', { name: 'Login', exact: true }).click();

    await expect(panel).toContainText('session active');
    await expect(panel).toContainText('alice-client');
    await expect(panel).toContainText('Token');
    await expect(panel).toContainText('redacted');
    await expect(panel).toContainText('Session TTL');
    await expect(panel).toContainText('Ticket TTL');
    await expect(panel).toContainText('Ordinary same-origin tabs share localStorage');

    await panel.getByRole('button', { name: 'Create WS ticket' }).click();
    await expect(panel).toContainText('Create WS ticket');
    await expect(panel).toContainText('200');
    await panel.getByRole('button', { name: 'Expired auth ticket' }).click();
    await expect(panel).toContainText('Expired auth WS ticket');

    await panel.getByRole('button', { name: 'Bad credentials' }).click();
    await expect(panel).toContainText('Bad credentials');
    await expect(panel).toContainText('401');

    await panel.getByRole('button', { name: 'Missing auth ticket' }).click();
    await expect(panel).toContainText('Missing auth WS ticket');

    const panelText = await panel.textContent();
    expect(panelText).not.toContain('secret-token-value');
    expect(panelText).not.toContain('secret-ticket-value');
    expect(panelText).not.toContain('local-secret');
});

test('refreshes rooms and clients state with authenticated REST evidence', async ({ page }) => {
    await page.addInitScript((session) => {
        localStorage.setItem('auth.session', JSON.stringify(session));
    }, {
        clientId: 'alice-client',
        accessToken: 'secret-token-value',
        username: 'alice',
        sessionId: 'alice-session',
        expiresAtEpochMs: Date.now() + 60_000
    });

    const groupSnapshot = {
        group: {
            groupId: 'bb-group',
            displayName: 'bb-group',
            status: 'active',
            snapshotVersion: 3,
            created: { atEpochMs: 1_000 },
            updated: { atEpochMs: 2_000 }
        },
        memberCount: 1,
        onlineMemberCount: 1,
        activeSessions: [{
            sessionId: 'alice-session',
            connectedAtEpochMs: 3_000,
            lastHeartbeatAtEpochMs: 4_000
        }]
    };
    const clientSnapshot = {
        principal: {
            principalId: 'alice-client',
            username: 'alice',
            status: 'active',
            snapshotVersion: 2,
            created: { atEpochMs: 1_000 },
            updated: { atEpochMs: 2_000 }
        },
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: 4_000,
        activeSessions: [{
            sessionId: 'alice-session',
            connectedAtEpochMs: 3_000,
            authenticatedAtEpochMs: 2_500,
            lastHeartbeatAtEpochMs: 4_000
        }]
    };
    const emptyGroupSnapshot = {
        group: {
            groupId: 'empty-group',
            displayName: 'empty-group',
            status: 'active',
            snapshotVersion: 1,
            created: { atEpochMs: 9_000 },
            updated: { atEpochMs: 9_500 }
        },
        memberCount: 0,
        onlineMemberCount: 0,
        activeSessions: []
    };
    const offlineClientSnapshot = {
        principal: {
            principalId: 'offline-client',
            username: 'offline-user',
            status: 'active',
            snapshotVersion: 1,
            created: { atEpochMs: 9_000 },
            updated: { atEpochMs: 9_500 }
        },
        isOnline: false,
        activeSessionCount: 0,
        lastSeenAtEpochMs: 500,
        activeSessions: []
    };
    const groupEvents = {
        events: [{
            eventId: 'group-event-1',
            eventType: 'member-joined',
            groupId: 'bb-group',
            snapshotVersion: 2,
            occurredAtEpochMs: Date.now()
        }]
    };
    const clientEvents = {
        events: [{
            eventId: 'client-event-1',
            eventType: 'session-connected',
            principalId: 'alice-client',
            snapshotVersion: 1,
            occurredAtEpochMs: Date.now()
        }]
    };

    await page.route('http://localhost:8080/api/state/apps/**', async (route) => {
        if (!route.request().headers().authorization) {
            await route.fulfill({
                status: 401,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'missing token' })
            });
            return;
        }

        const url = new URL(route.request().url());
        const pathname = url.pathname;
        const body = pathname.includes('/clients/') && pathname.includes('/events')
            ? clientEvents
            : pathname.includes('/groups/') && pathname.includes('/events')
            ? groupEvents
            : pathname.includes('/clients')
            ? [clientSnapshot, offlineClientSnapshot]
            : pathname.endsWith('/groups')
            ? [groupSnapshot, emptyGroupSnapshot]
            : groupSnapshot;

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body)
        });
    });

    await page.goto(
        '/?provider=simulated&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&tab=rooms-clients'
    );

    const panel = page.locator('#panel-rooms-clients');
    await expect(page.getByRole('tab', { name: 'Groups/Clients' }))
        .toHaveAttribute('aria-selected', 'true');
    await expect(panel).toContainText('auth attached');
    await expect(page.getByLabel('Global Client')).toHaveValue('alice-client');
    await expect(page.getByLabel('Global Session')).toHaveValue('alice-session');
    await page.getByLabel('Global Room').fill('bb-group');
    await page.getByRole('button', { name: 'Show details' }).click();
    const runState = page.locator('.run-header');
    await expect(runState.locator('.metric').filter({ hasText: 'Room' })).toContainText('bb-group');
    await expect(runState.locator('.metric').filter({ hasText: 'User' })).toContainText('alice');
    await expect(runState.locator('.metric').filter({ hasText: 'Session' })).toContainText('alice-session');
    await expect(panel.getByRole('textbox', { name: 'Group' })).toHaveValue('bb-group');
    await panel.getByRole('button', { name: 'Refresh state' }).click();
    await panel.getByRole('button', { name: 'List groups' }).click();
    await panel.getByRole('button', { name: 'List clients' }).click();

    await expect(panel).toContainText('bb-group');
    await expect(panel).toContainText('empty-group');
    await expect(panel).toContainText('alice-client');
    await expect(panel).toContainText('offline-client');
    await expect(panel).toContainText('member-joined');
    await expect(panel).toContainText('session-connected');
    await expect(panel.locator('.metric').filter({ hasText: 'Current client member' })).toContainText('yes');
    await expect(panel.locator('.metric').filter({ hasText: 'Other browser visible' })).toContainText('no');
    await panel.getByLabel('Expected other client').fill('alice');
    await expect(panel.locator('.metric').filter({ hasText: 'Other browser visible' })).toContainText('yes');

    const groupsTable = panel.locator('.rooms-subpanel').nth(0).locator('.state-table-row');
    const clientsTable = panel.locator('.rooms-subpanel').nth(1).locator('.state-table-row');
    await expect(groupsTable.first()).toContainText('bb-group');
    await expect(clientsTable.first()).toContainText('alice-client');

    await panel.getByLabel('Group sort').selectOption('created-desc');
    await expect(groupsTable.first()).toContainText('empty-group');
    await panel.getByLabel('Client sort').selectOption('created-desc');
    await expect(clientsTable.first()).toContainText('offline-client');

    await panel.getByLabel('Groups with members').check();
    await expect(panel).not.toContainText('empty-group');
    await expect(panel).toContainText('1/2 groups');

    await panel.getByLabel('Online clients').check();
    await expect(panel).not.toContainText('offline-client');
    await expect(panel).toContainText('1/2 clients');

    await panel.getByRole('button', { name: 'Join group', exact: true }).click();
    await expect(panel).toContainText('Join group');
    await expect(panel).toContainText('200');
    await expect(page.getByLabel('Global Room')).toHaveValue('bb-group');

    await page.getByRole('tab', { name: 'WebSocket' }).click();
    const websocketPanel = page.locator('#panel-websocket');
    await expect(websocketPanel.getByLabel('Payload Preset')).toHaveValue('group-message');
    await expect(websocketPanel.getByLabel('WebSocket route preview')).toContainText('Group bb-group');
    await expect(websocketPanel.getByRole('button', { name: 'Send JSON to group bb-group' })).toBeEnabled();
});

test('surfaces browser-rallar signaling and RTC connection status', async ({ page }) => {
    await page.addInitScript((session) => {
        localStorage.setItem('auth.session', JSON.stringify(session));
    }, {
        clientId: 'alice-client',
        accessToken: 'secret-token-value',
        username: 'alice',
        sessionId: 'alice-session',
        expiresAtEpochMs: Date.now() + 60_000
    });

    await page.goto(
        '/?provider=browser-rallar&apiBaseUrl=http%3A%2F%2Flocalhost%3A8080&roomId=awesome&tab=manual-rallar'
    );
    await page.waitForFunction(() => typeof (window as any).__blackBoxRallarEmit === 'function');
    await page.getByRole('button', { name: 'Show details' }).click();
    await expect(page.locator('.run-header').locator('.metric').filter({ hasText: 'Runtime' }))
        .toContainText('configured');
    await page.evaluate(async () => {
        const emit = (window as any).__blackBoxRallarEmit as (event: any) => void | Promise<void>;
        const wsStatus = {
            sessionId: 'alice-session',
            url: 'ws://localhost:8080/api/ws/alice-session',
            connectState: 'connected',
            readyState: 'open',
            isOpen: true,
            reconnecting: false,
            reconnectEnabled: true,
            reconnectAttempts: 0,
            maxReconnectAttempts: 3,
            reconnectExhausted: false
        };
        const rtcStatus = {
            sessionId: 'alice-session',
            laneId: 'realtime',
            knownPeerIds: ['bob-session'],
            activePeerIds: ['bob-session'],
            readyPeerIds: ['bob-session'],
            peerIdsWithNoReconnectableLanes: [],
            peers: []
        };

        await emit({
            kind: 'diagnostic',
            topic: 'rallar.browser.ws.lifecycle',
            connection: 'manualRtc',
            actor: 'alice',
            transport: 'realtime',
            roomId: 'awesome',
            data: {
                kind: 'open',
                status: wsStatus
            }
        });
        await emit({
            kind: 'diagnostic',
            topic: 'rallar.browser.connect_completed',
            connection: 'manualRtc',
            actor: 'alice',
            transport: 'realtime',
            roomId: 'awesome',
            laneId: 'realtime',
            data: {
                status: 'connected',
                connection: 'manualRtc',
                roomId: 'awesome',
                wsStatus,
                rtcStatus
            }
        });
    });

    const trace = page.locator('[aria-label="Rallar browser trace"]');
    await expect(trace).toContainText('Signal WS: open');
    await expect(trace).toContainText('RTC: ready');
    await expect(trace).toContainText('Group: awesome');
    await expect(trace).toContainText('Peers: ready 1 / active 1 / known 1');

    const runState = page.locator('.run-header');
    await expect(runState.locator('.metric').filter({ hasText: 'Signal WS' })).toContainText('open');
    await expect(runState.locator('.metric').filter({ hasText: 'RTC' })).toContainText('ready');
    await expect(runState.locator('.metric').filter({ hasText: 'Room' })).toContainText('awesome');

    await page.evaluate<void, WsProbeScriptArg>(
        ({ joinedGroupSnapshot, sentLifecycle }) => {
            (window as any).__lastRallarWsSend = undefined;
            (window as any).__rallarCallLog = [];
            (window as any).__rallarWsMessageHandler = undefined;
            let connected = false;
            const session = {
                clientId: 'alice-client',
                accessToken: 'secret-token-value',
                username: 'alice',
                sessionId: 'alice-session',
                expiresAtEpochMs: Date.now() + 60_000
            };
            (window as any).__rallarDirectFacade = {
                configure: (config: RallarApiClientConfig) => {
                    (window as any).__rallarCallLog.push({
                        kind: 'configure',
                        config
                    });
                },
                setDefaults: (defaults?: RallarDefaults) => {
                    (window as any).__rallarCallLog.push({
                        kind: 'setDefaults',
                        defaults
                    });
                },
                defaults: () => ({}),
                status: () => connected ? 'connected' : 'idle',
                isConnected: () => connected,
                session: () => session,
                auth: {
                    restore: () => session
                },
                start: async (config?: RallarStartOptions) => {
                    connected = true;
                    (window as any).__rallarCallLog.push({
                        kind: 'start',
                        config
                    });
                    return { session, connected: true };
                },
                connect: async () => {
                    connected = true;
                    return { status: 'connected' };
                },
                disconnect: async () => {
                    connected = false;
                },
                rooms: {
                    current: () => undefined,
                    list: () => [],
                    create: async (input: Parameters<BrowserRallarRooms['create']>[0]) => ({
                        ...joinedGroupSnapshot,
                        group: {
                            ...joinedGroupSnapshot.group,
                            groupId: typeof input !== 'string' && typeof input.groupId === 'string'
                                ? input.groupId
                                : joinedGroupSnapshot.group.groupId
                        }
                    }),
                    join: async (groupId: string) => ({
                        ...joinedGroupSnapshot,
                        group: { ...joinedGroupSnapshot.group, groupId }
                    })
                },
                people: {
                    list: () => []
                },
                messages: {
                    ws: {
                        send: async (input: Parameters<RallarWsMessageLane['send']>[0]) => {
                            if (!connected) {
                                throw new Error('Rallar direct facade is not connected.');
                            }
                            (window as any).__rallarCallLog.push({
                                kind: 'messages.ws.send',
                                input
                            });
                            (window as any).__lastRallarWsSend = input;
                            return {
                                msgId: sentLifecycle.msgId,
                                typeId: sentLifecycle.typeId,
                                lifecycle: () => sentLifecycle,
                                onEvent: () => () => undefined,
                                wait: async () => ({ status: 'settled', lifecycle: sentLifecycle }),
                                cancel: () => undefined
                            };
                        },
                        onMessage: (
                            _selector: Parameters<RallarWsMessageLane['onMessage']>[0],
                            handler: Parameters<RallarWsMessageLane['onMessage']>[1]
                        ) => {
                            (window as any).__rallarWsMessageHandler = handler;
                            return () => {
                                (window as any).__rallarWsMessageHandler = undefined;
                            };
                        }
                    }
                },
                ws: {
                    status: () => ({ readyState: 'open', isOpen: connected }),
                    waitForOpen: async () => ({ status: 'open' })
                },
                rtc: {
                    status: () => ({ readyPeerIds: ['bob-session'] })
                },
                realtime: {
                    health: () => ({ connected })
                }
            };
        },
        {
            joinedGroupSnapshot: createGroupSnapshotFixture({
                applicationId: 'rallar-server',
                workspaceId: 'default',
                groupId: 'awesome',
                sessionIds: ['alice-session']
            }),
            sentLifecycle: createInitialALDeliveryLifecycle({
                msgId: 'ws-probe-message',
                typeId: 'room.black-box.ws.probe',
                ackMode: 'none',
                receiptAlgo: 'none',
                expiresAtMs: Date.now() + 60_000,
                submittedAtMs: Date.now()
            })
        }
    );
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar Direct live/ })
        .click();
    await page.getByRole('tab', { name: 'WebSocket' }).click();
    const websocketPanel = page.locator('#panel-websocket');
    await expect(websocketPanel).toContainText('Signal WS');
    await expect(websocketPanel).toContainText('open');
    await expect(websocketPanel.getByLabel('WebSocket route preview')).toContainText('Group awesome');
    await websocketPanel.getByLabel('Payload Preset').selectOption('group-message');
    await expect(websocketPanel.getByLabel('WebSocket route preview')).toContainText('Group awesome');
    await websocketPanel.getByRole('textbox', { name: 'Type ID', exact: true }).fill('room.black-box.ws.probe');
    await websocketPanel.getByRole('textbox', { name: 'Topic ID', exact: true }).fill('room.black-box.ws.probe');
    await websocketPanel.getByLabel('Payload JSON').fill(JSON.stringify(
        {
            text: 'hello over rallar ws'
        },
        null,
        2
    ));
    await websocketPanel.getByRole('button', { name: 'Subscribe WS', exact: true }).click();
    await expect(websocketPanel).toContainText('rallar.direct.ws.subscribe.completed');
    await websocketPanel.getByRole('button', { name: 'Send JSON' }).click();
    await expect(websocketPanel).toContainText('rallar.direct.ws.send.completed');
    await expect.poll(async () => page.evaluate(() => (window as any).__lastRallarWsSend))
        .not.toBeUndefined();
    const callLog = await page.evaluate(() => (window as any).__rallarCallLog);
    expect(callLog).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'start',
            config: expect.objectContaining({
                connect: true
            })
        }),
        expect.objectContaining({
            kind: 'messages.ws.send'
        })
    ]));
    const lastRallarWsSend = await page.evaluate(() => (window as any).__lastRallarWsSend);
    expect(lastRallarWsSend).toMatchObject({
        applicationId: 'rallar-server',
        workspaceId: 'default',
        roomId: 'awesome',
        groupId: 'awesome',
        scope: 'room',
        contextId: 'awesome',
        topicId: 'room.black-box.ws.probe',
        typeId: 'room.black-box.ws.probe',
        payload: {
            text: 'hello over rallar ws'
        }
    });
    await page.evaluate(() => {
        (window as any).__rallarWsMessageHandler?.({
            roomId: 'awesome',
            typeId: 'room.black-box.ws.probe',
            topicId: 'room.black-box.ws.probe',
            contextId: 'awesome',
            senderId: 'bob',
            payload: {
                text: 'received over rallar ws'
            }
        });
    });
    await expect(websocketPanel).toContainText('rallar.direct.ws.message');
    await expect(websocketPanel).toContainText('received over rallar ws');
    const receivedPanel = websocketPanel.getByLabel('Received WebSocket messages');
    await expect(receivedPanel).toContainText('Received WS Messages');
    await expect(receivedPanel).toContainText('received over rallar ws');
    await expect(receivedPanel).toContainText('room.black-box.ws.probe / room.black-box.ws.probe');
    await expect(receivedPanel).toContainText('group awesome');
});

test('keeps WebSocket Rallar actions direct-only in simulated mode', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=websocket');

    const panel = page.locator('#panel-websocket');
    await expect(page.getByRole('tab', { name: 'WebSocket' }))
        .toHaveAttribute('aria-selected', 'true');
    await expect(panel).toContainText('Rallar WS Messages');
    await expect(panel).toContainText('Raw WebSocket Diagnostics');
    await expect(panel.getByRole('button', { name: 'Wait Rallar WS open' })).toBeDisabled();
    await panel.getByLabel('Connection').fill('playwrightWs');
    await panel.getByLabel('Timeout').fill('300');
    await panel.getByLabel('Payload JSON').fill(JSON.stringify(
        {
            kind: 'playwright-ws',
            message: 'hello websocket command center'
        },
        null,
        2
    ));

    await panel.getByRole('button', { name: 'Configure WS' }).click();
    await expect(panel).toContainText('rallar.direct.raw_ws.configure.completed');

    await panel.getByRole('button', { name: 'Send JSON' }).click();
    await expect(panel).toContainText('Direct Rallar operations require provider=browser-rallar');
    await expect(panel).not.toContainText('rallar.bb.fake.ws.message');
    await expect(panel).toContainText('Inbound');
    await expect(panel).toContainText('Outbound');
});

test('wraps room-scoped WebSocket group messages and validates group configuration', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=websocket&roomId=bb-group');

    const panel = page.locator('#panel-websocket');
    const routePreview = panel.getByLabel('WebSocket route preview');
    const receivedPanel = panel.getByLabel('Received WebSocket messages');
    await expect(page.getByRole('tab', { name: 'WebSocket' }))
        .toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByLabel('Payload Preset')).toHaveValue('group-message');
    await expect(routePreview).toContainText('Group bb-group');
    await expect(routePreview).toContainText('Context bb-group');
    await expect(receivedPanel).toContainText('not listening');
    await expect(receivedPanel).toContainText('No received WebSocket messages');
    await expect(panel.getByRole('button', { name: 'Send JSON to group bb-group' })).toBeEnabled();

    await panel.getByLabel('Payload Preset').selectOption('group-message');
    await expect(routePreview).toContainText('Group bb-group');
    await expect(routePreview).toContainText('Context bb-group');
    await expect(panel.getByRole('button', { name: 'Send JSON to group bb-group' })).toBeEnabled();

    await panel.getByRole('textbox', { name: 'Group', exact: true }).fill('');
    await expect(panel.getByRole('textbox', { name: 'Context ID', exact: true })).toHaveValue('room');
    await expect(routePreview).toContainText('No group selected');

    await panel.getByRole('button', { name: 'Send JSON to group' }).click();
    await expect(panel).toContainText('Room-scoped WS sends require a Group.');

    await panel.getByRole('textbox', { name: 'Group', exact: true }).fill('bb-group');
    await expect(panel.getByRole('textbox', { name: 'Context ID', exact: true })).toHaveValue('bb-group');
    await expect(panel.getByRole('textbox', { name: 'Type ID', exact: true })).toHaveValue('room.manual.message');
    await expect(panel.getByRole('textbox', { name: 'Topic ID', exact: true })).toHaveValue('room.manual.message');
    await expect(panel.getByRole('textbox', { name: 'Context ID', exact: true })).toHaveValue('bb-group');

    await panel.getByRole('button', { name: 'Send JSON to group bb-group' }).click();
    await expect(panel).toContainText('Direct Rallar operations require provider=browser-rallar');
    await expect(panel).toContainText('room.manual.message');
    await expect(panel).toContainText('bb-group');
    await expect(receivedPanel).toContainText('No received WebSocket messages');
    await expect(panel.locator('.websocket-status-grid .metric').filter({ hasText: 'Group' })).toContainText(
        'bb-group'
    );
    await expect(panel.locator('.websocket-status-grid .metric').filter({ hasText: 'Selector' })).toContainText(
        'room.manual.message / room.manual.message'
    );
});

test('runs the RTC delivery matrix with scoped addressing and NACK diagnostics', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=manual-rallar');

    const panel = page.locator('#panel-manual-rallar');
    await panel.getByLabel('Application').fill('playwright-app');
    await panel.getByLabel('Workspace').fill('playwright-workspace');
    await panel.getByLabel('Group').fill('playwright-rtc-matrix');
    await panel.getByLabel('Target Client').fill('bob-peer');
    await panel.getByRole('button', { name: 'multicast', exact: true }).click();
    await panel.getByLabel('Multicast Clients').fill('bob-peer, charlie-peer');
    await panel.getByLabel('Scope JSON').fill(JSON.stringify({ tenant: 'playwright' }));
    await panel.getByLabel('Room Ref JSON').fill(JSON.stringify({
        type: 'group',
        id: 'playwright-rtc-matrix'
    }));
    await panel.getByLabel('Min Snapshot').fill('7');
    await panel.getByLabel('Payload JSON').fill(JSON.stringify(
        {
            topic: 'playwright.rtc.matrix',
            message: 'hello rtc matrix'
        },
        null,
        2
    ));

    await panel.getByRole('button', { name: 'Run Realtime Matrix' }).click();
    await expect(panel).toContainText('RTC realtime delivery matrix');
    await expect(panel).toContainText('manual-rtc-send-direct-3');
    await expect(panel).toContainText('manual-rtc-send-multicast-4');
    await expect(panel).toContainText('manual-rtc-send-broadcast-5');

    await panel.getByRole('button', { name: 'Run Messages Matrix' }).click();
    await expect(panel).toContainText('RTC messages.rtc delivery matrix');
    await expect(panel).toContainText('manual-rtc-send-multicast-10');
    await expect(panel).toContainText('manual-rtc-send-broadcast-11');

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar Direct live/ })
        .click();
    await page.getByRole('tab', { name: 'Topology' }).click();
    const topologyPanel = page.locator('#panel-topology');
    await expect(topologyPanel).toBeVisible();
    await topologyPanel.getByLabel('Node Limit').selectOption('50');
    await topologyPanel.getByLabel('Search').fill('bob-peer');
    await expect(topologyPanel.getByLabel('Node Limit')).toHaveValue('50');
    await expect(topologyPanel.locator('.topology-node-list').first()).toContainText('bob-peer');
    await expect(topologyPanel.locator('.metric').filter({ hasText: 'Route cmds' }))
        .toContainText(/Route cmds(?:[6-9]|\d{2,})/);
    await expect(topologyPanel.locator('.metric').filter({ hasText: 'RTC routes' }))
        .toContainText(/RTC routes(?:[6-9]|\d{2,})/);

    await page.getByRole('tab', { name: 'RTC Diagnostics' }).click();
    const diagnosticsPanel = page.locator('#panel-rtc-diagnostics');
    await expect(diagnosticsPanel).toContainText('Ready Peers');
    await expect(diagnosticsPanel).toContainText('Active Peers');
    await expect(diagnosticsPanel).toContainText('bob-peer');
    await expect(diagnosticsPanel).toContainText('charlie-peer');
    await expect(diagnosticsPanel).toContainText('Lane Health');

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await openRunnerSurface(page, 'manual-rallar');
    await panel.getByRole('button', { name: 'NACK Probe' }).click();
    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar Direct live/ })
        .click();
    await page.getByRole('tab', { name: 'RTC Diagnostics' }).click();
    await expect(diagnosticsPanel).toContainText('NACK');
    await expect(diagnosticsPanel).toContainText('not-yet-in-sync');
});

test('builds and runs a command-center flow', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=flow-builder');

    const panel = page.locator('#panel-flow-builder');
    await expect(page.getByRole('tab', { name: 'Builder' }))
        .toHaveAttribute('aria-selected', 'true');
    await expect(panel).toContainText('Auth, REST, WS, RTC smoke');
    await panel.getByLabel('Variables JSON').fill(JSON.stringify(
        {
            providerMode: 'simulated',
            environment: 'playwright',
            apiBaseUrl: 'http://localhost:8080',
            wsUrl: 'ws://localhost:8080/api/ws/{auth.sessionId}?ticket={auth.wsTicket}',
            applicationId: 'playwright-app',
            workspaceId: 'playwright-workspace',
            groupId: 'playwright-flow-group',
            actor: 'alice',
            sessionId: 'alice-session',
            username: 'alice',
            password: 'local-password',
            rtcConnection: 'flowRtc',
            wsConnection: 'flowWs',
            targetClient: 'bob-peer',
            multicastClients: 'bob-peer,charlie-peer',
            typeId: 'flow.type',
            topicId: 'flow.topic',
            topic: 'flow.message',
            timeoutMs: 5000,
            payload: {
                topic: 'flow.message',
                text: 'hello flow builder'
            }
        },
        null,
        2
    ));

    await panel.getByRole('button', { name: 'Add wait' }).click();
    await expect(panel.getByLabel('Flow JSON')).toHaveValue(/wait-10/);
    await panel.getByRole('button', { name: 'Run Flow' }).click();

    await expect(panel).toContainText('flow-auth-login');
    await expect(panel).toContainText('flow-ws-send');
    await expect(panel).toContainText('flow-rtc-send');
    await expect(panel).toContainText('completed');
    await expect(panel).toContainText('Runner Scenario Preview');
});

test('shows shared-test recipes and imports a runner artifact bundle', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=shared-test');

    await expect(page.getByRole('tab', { name: 'Advanced' })).toHaveAttribute(
        'aria-selected',
        'true'
    );

    const panel = page.locator('#panel-shared-test');
    await expect(panel.getByRole('heading', { name: 'Recipe Catalog' })).toBeVisible();
    await expect(panel).toContainText('Group And WebSocket Setup');
    await expect(panel).toContainText('Memory Delivery');

    await panel.getByLabel('Search').fill('seeded');
    await expect(panel).toContainText('Memory Seeded Traffic');
    await panel.getByRole('button', { name: /Memory Seeded Traffic/ }).click();
    await expect(panel).toContainText('expanded-plan replay artifacts');

    await panel.getByLabel('Artifact Files').setInputFiles([
        path.join(ARTIFACT_FIXTURE_DIR, 'report.json'),
        path.join(ARTIFACT_FIXTURE_DIR, 'events.jsonl'),
        path.join(ARTIFACT_FIXTURE_DIR, 'failures.json'),
        path.join(ARTIFACT_FIXTURE_DIR, 'metadata.json'),
        path.join(ARTIFACT_FIXTURE_DIR, 'expanded-plan.json'),
        path.join(ARTIFACT_FIXTURE_DIR, 'matrix-summary.json')
    ]);

    await expect(panel.getByRole('heading', { name: 'Imported Summary' })).toBeVisible();
    await expect(panel).toContainText('valid');
    await expect(panel).toContainText('Imported Event Stream');
    await expect(panel).toContainText('aliceWaits');
    await expect(panel).toContainText('Replay Recipe');
});

test('shows distributed recipe composite preflight before staging', async ({ page }) => {
    const run = {
        runId: 'demo-run',
        createdAtEpochMs: Date.now() - 10_000,
        updatedAtEpochMs: Date.now() - 1_000,
        agents: [],
        commands: [],
        results: [],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    };

    await page.route('http://localhost:5180/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname === '/runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ runs: [run] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(run)
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/distributed-runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ distributedRuns: [] })
            });
            return;
        }
        await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'not found' })
        });
    });

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
        origin: 'http://127.0.0.1:5176'
    });
    await page.goto('/?provider=simulated&workspace=black-box-runner&tab=distributed-recipes&roomId=bb-group');

    await expect(page.getByRole('tab', { name: 'Advanced' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    const panel = page.locator('#panel-distributed-recipes');
    const authoring = panel.getByLabel('Generate With AI');
    await expect(authoring.getByRole('heading', { name: 'Generate With AI' })).toBeVisible();
    await authoring.getByLabel('Prompt Template', { exact: true }).selectOption('rtc-realtime-position');
    await expect(authoring.getByLabel('Prompt template preview')).toContainText('Template: RTC Position Stream');
    await expect(authoring.getByLabel('Prompt variables')).toContainText('groupId');
    await expect(authoring.getByLabel('Prompt variables')).toContainText('[REDACTED]');
    await authoring.getByRole('button', { name: 'Copy Prompt' }).click();
    const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText());
    expect(copiedPrompt).toContain('Template: RTC Position Stream');
    expect(copiedPrompt).toContain('RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA');
    expect(copiedPrompt).toContain('"sessionId": "[REDACTED]"');

    const generatedManifest = {
        schemaVersion: 1,
        distributedRunId: 'dist-ai-authoring',
        controlRunId: 'demo-run',
        displayName: 'AI authoring smoke',
        group: {
            applicationId: 'rallar-server',
            workspaceId: 'black-box-runner',
            groupId: 'bb-group'
        },
        recipes: [{
            recipeId: 'ai-health-recipe',
            variables: {},
            recipe: {
                schemaVersion: 1,
                recipeId: 'ai-health-recipe',
                commands: [{
                    kind: 'health',
                    commandId: 'ai-health'
                }]
            }
        }],
        targetPolicy: {
            mode: 'all-online-group-members',
            expectedParticipantCount: 1
        },
        variables: {},
        roleAssignments: [],
        ackTimeoutMs: 30000,
        barrier: { enabled: false },
        startMode: 'manual',
        groupAssertions: [],
        metadata: {}
    };
    await authoring.getByRole('textbox', { name: 'Generated JSON' }).fill(JSON.stringify(generatedManifest, null, 2));
    const generatedValidation = authoring.getByRole('region', { name: 'Generated JSON validation' });
    await expect(generatedValidation).toContainText('Validation status: valid');
    await expect(generatedValidation).toContainText('ai-health-recipe');

    await expect(panel.getByRole('heading', { name: 'Recipe Catalog' })).toBeVisible();
    const catalog = panel.locator('.distributed-recipes-catalog');

    await catalog.getByLabel('Search').fill('rtc realtime');
    const rtcRow = catalog.locator('.distributed-recipe-row').filter({
        has: page.getByText('RTC Realtime', { exact: true })
    });
    await rtcRow.getByRole('checkbox').check();
    await expect(rtcRow).toContainText('Preflight');
    await expect(rtcRow).toContainText('Effective ops');
    await expect(rtcRow).toContainText('104');
    await expect(rtcRow).toContainText('Loop x100');
    await expect(rtcRow).toContainText('Rallar auth/signaling');
    await expect(rtcRow).toContainText('RTC peers');
    await expect(rtcRow.getByLabel('Recipe execution tree')).toContainText('rtc-realtime-position-loop');

    await catalog.getByLabel('Search').fill('composite');
    const compositeRow = catalog.locator('.distributed-recipe-row').filter({ hasText: 'Composite Evidence' });
    await compositeRow.getByRole('checkbox').check();
    await expect(compositeRow).toContainText('parallel group');
    await expect(compositeRow).toContainText('Wait/assert guard');
    await expect(compositeRow).toContainText('Assert predicate');

    const selectedPreflight = panel.getByLabel('Selected recipe preflight');
    await expect(selectedPreflight).toContainText('Selected recipes');
    await expect(selectedPreflight).toContainText('Effective ops');
    await expect(selectedPreflight).toContainText('RTC Realtime preflight');
    await expect(selectedPreflight).toContainText('Composite Evidence preflight');
});

test('uses fresh world-fleet target previews after loading an older distributed run', async ({ page }) => {
    const run = {
        runId: 'demo-run',
        createdAtEpochMs: Date.now() - 10_000,
        updatedAtEpochMs: Date.now() - 1_000,
        agents: [],
        commands: [],
        results: [],
        events: [],
        stats: [],
        reports: [],
        heartbeats: []
    };
    const group = {
        applicationId: 'rallar-server',
        workspaceId: 'default',
        groupId: 'bb-group'
    };
    const staleResolution = {
        group,
        resolvedAtEpochMs: Date.now() - 5_000,
        staleAfterMs: 30_000,
        targetPolicyMode: 'all-online-group-members',
        targetAgentIds: ['agent-a', 'agent-b'],
        roleAssignments: [],
        blockers: [],
        summary: {
            agents: 2,
            targetable: 2,
            selected: 2,
            expectedParticipantCount: 2,
            missingExpectedParticipants: 0,
            staleAgents: 0,
            offlineAgents: 0,
            wrongGroupAgents: 0,
            assertionCapabilityBlockedAgents: 0,
            agentsWithoutIdentity: 0,
            roleCounts: {},
            regions: {},
            providers: {}
        }
    };
    const freshResolution = {
        ...staleResolution,
        resolvedAtEpochMs: Date.now(),
        targetAgentIds: Array.from({ length: 50 }, (_, index) => `agent-${String(index + 1).padStart(2, '0')}`),
        summary: {
            ...staleResolution.summary,
            agents: 50,
            targetable: 50,
            selected: 50,
            expectedParticipantCount: 50
        }
    };
    const staleDistributedRun = {
        distributedRunId: 'dist-stale-world',
        controlRunId: 'demo-run',
        state: 'draft',
        createdAtEpochMs: Date.now() - 6_000,
        updatedAtEpochMs: Date.now() - 5_000,
        targetAgentIds: staleResolution.targetAgentIds,
        targetResolution: staleResolution,
        manifest: toExplicitDistributedManifest({
            distributedRunId: 'dist-stale-world',
            controlRunId: 'demo-run',
            displayName: 'Stale world fleet run',
            group,
            recipes: [{
                recipeId: 'stale-health',
                variables: {},
                recipe: {
                    schemaVersion: 1,
                    recipeId: 'stale-health',
                    commands: [{ kind: 'health', commandId: 'stale-health' }]
                }
            }],
            targetPolicy: {
                mode: 'all-online-group-members',
                expectedParticipantCount: 2
            }
        }),
        commandLinks: [],
        rollup: {
            state: 'draft',
            ok: false,
            summary: {
                participants: 2,
                readyParticipants: 0,
                passedParticipants: 0,
                failedParticipants: 0,
                recipes: 1,
                passedRecipes: 0,
                failedRecipes: 0,
                groupAssertions: 0,
                passedGroupAssertions: 0,
                failedGroupAssertions: 0,
                blockingFailures: 0
            },
            failures: []
        }
    };

    await page.route(/https?:\/\/(localhost|127\.0\.0\.1):5180\/.*/, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname === '/runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ runs: [run] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(run)
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/distributed-runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ distributedRuns: [staleDistributedRun] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/distributed-runs/dist-stale-world') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(staleDistributedRun)
            });
            return;
        }
        if (request.method() === 'POST' && url.pathname === '/distributed-runs/resolve-targets') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(freshResolution)
            });
            return;
        }
        await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'not found' })
        });
    });

    await page.goto('/?provider=simulated&workspace=black-box-runner&tab=distributed-recipes&roomId=bb-group');

    const panel = page.locator('#panel-distributed-recipes');
    await panel.getByRole('button', { name: 'Refresh' }).click();
    await panel.locator('.distributed-run-list .distributed-run-row')
        .filter({ hasText: 'dist-stale-world' })
        .first()
        .click();
    const catalog = panel.locator('.distributed-recipes-catalog');
    await catalog.getByLabel('Search').fill('composite');
    await catalog.locator('.distributed-recipe-row')
        .filter({ hasText: 'Composite Evidence' })
        .getByRole('checkbox')
        .check();
    await panel.getByLabel('Target Policy').selectOption('all-online-group-members');
    await panel.getByRole('button', { name: 'Resolve targets' }).click();

    await expect(panel).toContainText('Server preview selected 50/50');
    await expect(panel).not.toContainText('Server preview selected 2/50');
    await expect(panel.getByRole('button', { name: 'Stage' })).toBeEnabled();
});

test('shows distributed WS and RTC runtime diagnostics in the run monitor', async ({ page }) => {
    const now = Date.now();
    const diagnosticRecipe = {
        schemaVersion: 1,
        recipeId: 'diagnostic-recipe',
        commands: [{
            kind: 'parallel',
            commandId: 'root-parallel',
            maxConcurrency: 1,
            groups: [
                {
                    groupId: 'left',
                    commands: [{
                        kind: 'loop',
                        commandId: 'frame-loop',
                        count: 2,
                        commands: [{
                            kind: 'rtc.send',
                            commandId: 'position-send',
                            send: { frame: '{loop.iteration}' }
                        }]
                    }]
                },
                {
                    groupId: 'right',
                    commands: [
                        {
                            kind: 'wait',
                            commandId: 'wait-ready',
                            match: { topic: 'rallar.test.ready', payloadPath: 'state', equals: 'ready' }
                        },
                        {
                            kind: 'assert',
                            commandId: 'assert-event-count',
                            source: 'events.length',
                            operator: 'gte',
                            expected: 99
                        }
                    ]
                }
            ]
        }]
    };
    const controlRun = {
        runId: 'demo-run',
        createdAtEpochMs: now - 10_000,
        updatedAtEpochMs: now - 500,
        agents: [],
        commands: [
            {
                envelope: {
                    kind: 'command',
                    protocolVersion: 1,
                    runId: 'demo-run',
                    agentId: 'agent-a',
                    commandId: 'start-a',
                    command: {
                        kind: 'recipe.run',
                        recipe: diagnosticRecipe
                    }
                },
                queuedAtEpochMs: now - 5_000,
                dispatchedAtEpochMs: now - 4_900,
                completedAtEpochMs: now - 4_000,
                dispatchCount: 1
            },
            {
                envelope: {
                    kind: 'command',
                    protocolVersion: 1,
                    runId: 'demo-run',
                    agentId: 'agent-b',
                    commandId: 'start-b',
                    command: {
                        kind: 'recipe.run',
                        recipe: diagnosticRecipe
                    }
                },
                queuedAtEpochMs: now - 5_000,
                dispatchedAtEpochMs: now - 4_900,
                completedAtEpochMs: now - 3_900,
                dispatchCount: 1
            }
        ],
        results: [
            {
                kind: 'result',
                protocolVersion: 1,
                runId: 'demo-run',
                agentId: 'agent-a',
                commandId: 'start-a',
                ok: true,
                result: {
                    commandId: 'start-a',
                    kind: 'recipe.run',
                    status: 'ok',
                    ok: true,
                    startedAtEpochMs: now - 4_900,
                    endedAtEpochMs: now - 4_000,
                    durationMs: 900
                }
            },
            {
                kind: 'result',
                protocolVersion: 1,
                runId: 'demo-run',
                agentId: 'agent-b',
                commandId: 'start-b',
                ok: false,
                error: {
                    code: 'ASSERTION_FAILED',
                    message: 'Receiver did not observe payload.'
                },
                result: {
                    commandId: 'start-b',
                    kind: 'recipe.run',
                    status: 'failed',
                    ok: false,
                    startedAtEpochMs: now - 4_900,
                    endedAtEpochMs: now - 3_900,
                    durationMs: 1_000,
                    value: {
                        recipeId: 'diagnostic-recipe',
                        results: [{
                            commandId: 'root-parallel',
                            kind: 'parallel',
                            status: 'failed',
                            ok: false,
                            startedAtEpochMs: now - 4_850,
                            endedAtEpochMs: now - 3_900,
                            durationMs: 950,
                            value: {
                                commandId: 'root-parallel',
                                groupCount: 2,
                                maxConcurrency: 1,
                                passed: 3,
                                failed: 1,
                                cancelled: false,
                                groups: [
                                    {
                                        groupId: 'left',
                                        commandCount: 1,
                                        passed: 1,
                                        failed: 0,
                                        cancelled: false,
                                        durationMs: 300,
                                        results: [{
                                            commandId: 'root-parallel:g1:left:c1:frame-loop',
                                            originalCommandId: 'frame-loop',
                                            parentCommandId: 'root-parallel',
                                            path: '$.groups[0=left].commands[0]',
                                            sourceRecipePath: '$.groups[0].commands[0]',
                                            childIndex: 0,
                                            commandIndex: 0,
                                            groupId: 'left',
                                            groupIndex: 0,
                                            result: {
                                                commandId: 'root-parallel:g1:left:c1:frame-loop',
                                                kind: 'loop',
                                                status: 'ok',
                                                ok: true,
                                                startedAtEpochMs: now - 4_820,
                                                endedAtEpochMs: now - 4_520,
                                                durationMs: 300,
                                                value: {
                                                    commandId: 'root-parallel:g1:left:c1:frame-loop',
                                                    iterations: 2,
                                                    childResultCount: 2,
                                                    passed: 2,
                                                    failed: 0,
                                                    cancelled: false,
                                                    results: [
                                                        {
                                                            commandId:
                                                                'root-parallel:g1:left:c1:frame-loop:i1:c1:position-send',
                                                            originalCommandId: 'position-send',
                                                            parentCommandId: 'root-parallel:g1:left:c1:frame-loop',
                                                            path: '$.iterations[1].commands[0]',
                                                            sourceRecipePath: '$.commands[0]',
                                                            childIndex: 0,
                                                            commandIndex: 0,
                                                            iteration: 1,
                                                            result: {
                                                                commandId:
                                                                    'root-parallel:g1:left:c1:frame-loop:i1:c1:position-send',
                                                                kind: 'rtc.send',
                                                                status: 'ok',
                                                                ok: true,
                                                                startedAtEpochMs: now - 4_800,
                                                                endedAtEpochMs: now - 4_700,
                                                                durationMs: 100,
                                                                value: { sent: true }
                                                            }
                                                        },
                                                        {
                                                            commandId:
                                                                'root-parallel:g1:left:c1:frame-loop:i2:c1:position-send',
                                                            originalCommandId: 'position-send',
                                                            parentCommandId: 'root-parallel:g1:left:c1:frame-loop',
                                                            path: '$.iterations[2].commands[0]',
                                                            sourceRecipePath: '$.commands[0]',
                                                            childIndex: 1,
                                                            commandIndex: 0,
                                                            iteration: 2,
                                                            result: {
                                                                commandId:
                                                                    'root-parallel:g1:left:c1:frame-loop:i2:c1:position-send',
                                                                kind: 'rtc.send',
                                                                status: 'ok',
                                                                ok: true,
                                                                startedAtEpochMs: now - 4_680,
                                                                endedAtEpochMs: now - 4_580,
                                                                durationMs: 100,
                                                                value: { sent: true }
                                                            }
                                                        }
                                                    ]
                                                }
                                            }
                                        }]
                                    },
                                    {
                                        groupId: 'right',
                                        commandCount: 2,
                                        passed: 1,
                                        failed: 1,
                                        cancelled: false,
                                        durationMs: 360,
                                        results: [
                                            {
                                                commandId: 'root-parallel:g2:right:c1:wait-ready',
                                                originalCommandId: 'wait-ready',
                                                parentCommandId: 'root-parallel',
                                                path: '$.groups[1=right].commands[0]',
                                                sourceRecipePath: '$.groups[1].commands[0]',
                                                childIndex: 0,
                                                commandIndex: 0,
                                                groupId: 'right',
                                                groupIndex: 1,
                                                result: {
                                                    commandId: 'root-parallel:g2:right:c1:wait-ready',
                                                    kind: 'wait',
                                                    status: 'ok',
                                                    ok: true,
                                                    startedAtEpochMs: now - 4_400,
                                                    endedAtEpochMs: now - 4_220,
                                                    durationMs: 180,
                                                    value: {
                                                        matched: true,
                                                        event: {
                                                            kind: 'message',
                                                            topic: 'rallar.test.ready',
                                                            atEpochMs: now - 4_250,
                                                            payload: { state: 'ready' }
                                                        }
                                                    }
                                                }
                                            },
                                            {
                                                commandId: 'root-parallel:g2:right:c2:assert-event-count',
                                                originalCommandId: 'assert-event-count',
                                                parentCommandId: 'root-parallel',
                                                path: '$.groups[1=right].commands[1]',
                                                sourceRecipePath: '$.groups[1].commands[1]',
                                                childIndex: 1,
                                                commandIndex: 1,
                                                groupId: 'right',
                                                groupIndex: 1,
                                                result: {
                                                    commandId: 'root-parallel:g2:right:c2:assert-event-count',
                                                    kind: 'assert',
                                                    status: 'failed',
                                                    ok: false,
                                                    startedAtEpochMs: now - 4_100,
                                                    endedAtEpochMs: now - 3_950,
                                                    durationMs: 150,
                                                    value: {
                                                        operator: 'gte',
                                                        expected: 99,
                                                        actual: 1,
                                                        exists: true,
                                                        passed: false
                                                    },
                                                    error: {
                                                        code: 'RALLAR_BLACK_BOX_ASSERT_FAILED',
                                                        message: 'Assert failed for events.length.'
                                                    }
                                                }
                                            }
                                        ]
                                    }
                                ]
                            },
                            error: {
                                code: 'RALLAR_BLACK_BOX_PARALLEL_CHILD_FAILED',
                                message:
                                    'Parallel failed at child command root-parallel:g2:right:c2:assert-event-count.'
                            }
                        }]
                    },
                    error: {
                        code: 'ASSERTION_FAILED',
                        message: 'Receiver did not observe payload.'
                    }
                }
            }
        ],
        events: [
            {
                kind: 'diagnostic',
                protocolVersion: 1,
                runId: 'demo-run',
                agentId: 'agent-b',
                commandId: 'start-b',
                eventId: 'diag-ws-unhandled',
                atEpochMs: now - 3_950,
                payload: {
                    eventId: 'runtime-diag-ws',
                    kind: 'diagnostic',
                    topic: 'rallar.browser.ws.unhandled_message',
                    atEpochMs: now - 3_950,
                    commandId: 'start-b',
                    transport: 'ws',
                    severity: 'warning',
                    payload: {
                        diagnosticSchemaVersion: 1,
                        diagnosticTypeId: 'rallar.browser.ws.unhandled_message',
                        topic: 'rallar.browser.ws.unhandled_message',
                        severity: 'warning',
                        message: 'Unhandled WS message',
                        transport: 'ws',
                        groupId: 'bb-group',
                        senderId: 'agent-a',
                        typeId: 'rallar.message',
                        topicId: 'room.payload',
                        contextId: 'bb-group',
                        resourceId: 'payload-1',
                        source: 'browser-rallar-runtime'
                    }
                }
            },
            {
                kind: 'diagnostic',
                protocolVersion: 1,
                runId: 'demo-run',
                agentId: 'agent-a',
                commandId: 'start-a',
                eventId: 'diag-rtc-lane',
                atEpochMs: now - 4_200,
                payload: {
                    eventId: 'runtime-diag-rtc',
                    kind: 'diagnostic',
                    topic: 'rallar.browser.rtc.data_channel_mismatch',
                    atEpochMs: now - 4_200,
                    commandId: 'start-a',
                    transport: 'realtime',
                    severity: 'warning',
                    payload: {
                        diagnosticSchemaVersion: 1,
                        diagnosticTypeId: 'rallar.browser.rtc.data_channel_mismatch',
                        topic: 'rallar.browser.rtc.data_channel_mismatch',
                        severity: 'warning',
                        message: 'Received data channel for different data channel name.',
                        transport: 'realtime',
                        groupId: 'bb-group',
                        peerId: 'agent-b',
                        laneId: 'rtc-data-channel',
                        source: 'browser-rallar-runtime'
                    }
                }
            }
        ],
        stats: [],
        reports: [],
        heartbeats: []
    };
    const distributedRun = {
        distributedRunId: 'dist-diagnostics',
        controlRunId: 'demo-run',
        state: 'failed',
        createdAtEpochMs: now - 6_000,
        updatedAtEpochMs: now - 3_800,
        stagedAtEpochMs: now - 5_500,
        startedAtEpochMs: now - 5_000,
        completedAtEpochMs: now - 3_800,
        targetAgentIds: ['agent-a', 'agent-b'],
        manifest: toExplicitDistributedManifest({
            distributedRunId: 'dist-diagnostics',
            controlRunId: 'demo-run',
            displayName: 'Diagnostics distributed',
            group: {
                applicationId: 'rallar-server',
                workspaceId: 'default',
                groupId: 'bb-group'
            },
            recipes: [{ recipeId: 'diagnostic-recipe', variables: {} }],
            targetPolicy: {
                mode: 'selected-agents',
                agentIds: ['agent-a', 'agent-b'],
                expectedParticipantCount: 2
            }
        }),
        commandLinks: [
            {
                phase: 'start',
                agentId: 'agent-a',
                commandId: 'start-a',
                recipeId: 'diagnostic-recipe',
                queuedAtEpochMs: now - 5_000
            },
            {
                phase: 'start',
                agentId: 'agent-b',
                commandId: 'start-b',
                recipeId: 'diagnostic-recipe',
                queuedAtEpochMs: now - 5_000
            }
        ],
        rollup: {
            state: 'failed',
            ok: false,
            summary: {
                participants: 2,
                readyParticipants: 2,
                passedParticipants: 1,
                failedParticipants: 1,
                recipes: 1,
                passedRecipes: 0,
                failedRecipes: 1,
                groupAssertions: 0,
                passedGroupAssertions: 0,
                failedGroupAssertions: 0,
                blockingFailures: 1
            },
            failures: [{
                kind: 'recipe',
                key: 'diagnostic-recipe',
                state: 'failed',
                error: {
                    code: 'RECIPE_FAILED',
                    message: 'Receiver did not observe payload.'
                }
            }]
        }
    };
    const distributedArtifact = {
        artifactSchemaVersion: 2,
        distributedRunId: 'dist-diagnostics',
        generatedAtEpochMs: now - 3_700,
        files: {
            'distributed-run.json': JSON.stringify(distributedRun, null, 2),
            'manifest.json': JSON.stringify(distributedRun.manifest, null, 2),
            'control-run.json': JSON.stringify(controlRun, null, 2),
            'report.json': JSON.stringify(
                {
                    schemaVersion: 2,
                    artifactSchemaVersion: 2,
                    execution: 'distributed-run',
                    distributedRunId: 'dist-diagnostics',
                    controlRunId: 'demo-run',
                    state: 'failed',
                    ok: false
                },
                null,
                2
            ),
            'results.jsonl': controlRun.results.map((result) => JSON.stringify(result)).join('\n'),
            'events.jsonl': controlRun.events.map((event) => JSON.stringify(event)).join('\n'),
            'failures.json': JSON.stringify(
                {
                    failures: distributedRun.rollup.failures
                },
                null,
                2
            ),
            'metadata.json': JSON.stringify(
                {
                    schemaVersion: 2,
                    artifactSchemaVersion: 2,
                    execution: 'distributed-run',
                    generatedAtEpochMs: now - 3_700
                },
                null,
                2
            )
        }
    };

    await page.route('http://localhost:5180/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname === '/runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ runs: [controlRun] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/runs/demo-run') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(controlRun)
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/distributed-runs') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ distributedRuns: [distributedRun] })
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/distributed-runs/dist-diagnostics') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(distributedRun)
            });
            return;
        }
        if (request.method() === 'GET' && url.pathname === '/distributed-runs/dist-diagnostics/artifacts') {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(distributedArtifact)
            });
            return;
        }
        await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'not found' })
        });
    });

    await page.goto('/?provider=simulated&workspace=black-box-runner&tab=distributed-recipes&roomId=bb-group');

    const panel = page.locator('#panel-distributed-recipes');
    await panel.locator('.distributed-run-list .distributed-run-row')
        .filter({ hasText: 'dist-diagnostics' })
        .first()
        .click();
    const diagnostics = panel.getByLabel('Distributed runtime diagnostics');
    await expect(diagnostics).toContainText('Runtime Diagnostics');
    await expect(diagnostics).toContainText('Unhandled WS message');
    await expect(diagnostics).toContainText('Received data channel for different data channel name.');
    await expect(diagnostics).toContainText('Related failure: start-b');
    const composite = panel.getByLabel('Distributed composite drilldowns');
    await expect(composite).toContainText('Composite Drilldowns');
    await expect(composite).toContainText('diagnostic-recipe');
    await expect(composite).toContainText('First failure');
    await expect(composite).toContainText('assert-event-count');
    await expect(composite).toContainText('expected 99');
    await expect(composite).toContainText('right');
    await expect(composite).toContainText('matched - rallar.test.ready');

    await diagnostics.getByLabel('Transport').selectOption('ws');
    await expect(diagnostics).toContainText('Unhandled WS message');
    await expect(diagnostics).not.toContainText('rtc-data-channel');

    await page.getByRole('tab', { name: 'Runs', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Runs', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    const runsPanel = page.locator('#panel-runs');
    await expect(runsPanel).toContainText('Distributed Analysis');
    await expect(runsPanel.locator('.runner-analysis-report')).toContainText('Analysis Report');
    await expect(runsPanel.locator('.runner-analysis-report')).toContainText('First failure');
    await expect(runsPanel.locator('.runner-analysis-report')).toContainText('ASSERTION_FAILED');
    await expect(runsPanel.locator('.runner-analysis-report')).toContainText('Distributed command failed');
    await expect(runsPanel.locator('.runner-analysis-report')).toContainText('Open the composite drilldown');
    await expect(runsPanel.locator('.runner-analysis-report')).toContainText('Unhandled WS message');
    await expect(runsPanel.locator('.distributed-artifact-validation')).toContainText('valid');
});

test('restores selected tab and redacted UI drafts after a fresh load', async ({ page }) => {
    await page.goto('/?provider=simulated&tab=rallar-server');
    await page.evaluate(() => localStorage.clear());
    await page.goto('/?provider=simulated&tab=rallar-server');

    const serverPanel = page.locator('#panel-rallar-server');
    const requestGrid = serverPanel.locator('.rest-workbench-grid');
    const requestEditors = serverPanel.locator('.rest-editors');
    await requestGrid.getByLabel('Method').selectOption('POST');
    await requestGrid.getByLabel('Path').fill('/api/private');
    await requestEditors.getByLabel('Headers JSON').fill(JSON.stringify({
        authorization: 'Bearer header-secret'
    }));
    await requestEditors.getByLabel('Body JSON').fill(JSON.stringify({
        password: 'body-secret'
    }));

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar black-box-runner/ })
        .click();
    await openRunnerSurface(page, 'manual-rallar');
    const manualPanel = page.locator('#panel-manual-rallar');
    await manualPanel.getByLabel('Group').fill('persisted-ui-room');
    await manualPanel.getByLabel('Payload JSON').fill(JSON.stringify({
        token: 'payload-secret',
        kind: 'probe'
    }));

    await page.getByRole('tab', { name: 'Event Stream' }).click();
    await page
        .locator('#panel-event-stream')
        .getByRole('button', { name: 'message', exact: true })
        .click();

    await page.goto('/?provider=simulated&experience=legacy');

    await expect(page.getByRole('tab', { name: 'Event Stream' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    await expect(
        page
            .locator('#panel-event-stream')
            .getByRole('button', { name: 'message', exact: true })
    )
        .toHaveClass(/selected/);

    await openRunnerSurface(page, 'manual-rallar');
    await expect(manualPanel.getByLabel('Group')).toHaveValue('persisted-ui-room');
    await expect(manualPanel.getByLabel('Payload JSON')).toHaveValue(/<redacted>/);

    await page.getByLabel('Rallar workspace mode')
        .getByRole('button', { name: /Rallar Direct live/ })
        .click();
    await page.getByRole('tab', { name: 'Rallar Server' }).click();
    await expect(requestGrid.getByLabel('Path')).toHaveValue('/api/private');
    await expect(requestEditors.getByLabel('Headers JSON')).toHaveValue(/<redacted>/);
    await expect(requestEditors.getByLabel('Body JSON')).toHaveValue(/<redacted>/);

    const storedValues = await page.evaluate(() => {
        const values: Record<string, string> = {};
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (key) {
                values[key] = localStorage.getItem(key) ?? '';
            }
        }
        return values;
    });
    const serializedStorage = JSON.stringify(storedValues);
    expect(serializedStorage).not.toContain('header-secret');
    expect(serializedStorage).not.toContain('body-secret');
    expect(serializedStorage).not.toContain('payload-secret');
});
