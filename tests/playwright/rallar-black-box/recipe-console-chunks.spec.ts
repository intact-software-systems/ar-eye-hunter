import { expect, test, type Browser } from '@playwright/test';

import type {
    AnalyzeWorkerRequest,
    AnalyzeWorkerResponse
} from '../../../apps/rallar-black-box/src/recipe-console/analyze/analyze-worker-contract.ts';
import { createAnalyzeLooseFiles } from './recipe-console-analyze-artifacts.ts';
import { installRecipeConsoleAnalyzeFixture } from './recipe-console-analyze-fixture.ts';
import { chooseAnalyzeFiles } from './recipe-console-analyze-helpers.ts';
import { ANALYZE_ROUTE } from './recipe-console-analyze-run-data.ts';
import { installRecipeConsoleTuneFixture } from './recipe-console-tune-fixture.ts';

type ColdEntryOptions = Readonly<{
    baseUrl?: string;
    ready?: string;
    authenticated?: boolean;
}>;

async function coldEntry(
    browser: Browser,
    url: string,
    visible: '.recipe-console' | '.app-shell',
    options: ColdEntryOptions = {}
) {
    const context = await browser.newContext();
    if (options.authenticated) {
        await context.addInitScript(() => {
            localStorage.setItem(
                'auth.session',
                JSON.stringify({
                    clientId: 'cold-entry-client',
                    sessionId: 'cold-entry-session',
                    username: 'cold-entry-operator',
                    accessToken: 'cold-entry-session-token',
                    expiresAtEpochMs: 4_000_000_000_000
                })
            );
        });
    }
    const page = await context.newPage();
    const requestedResources: string[] = [];
    page.on('request', (request) => {
        if (request.resourceType() === 'script' || request.resourceType() === 'stylesheet') {
            requestedResources.push(request.url());
        }
    });
    await page.goto(options.baseUrl ? new URL(url, options.baseUrl).href : url);
    await expect(page.locator(visible)).toBeVisible();
    if (options.ready) {
        await expect(page.locator(options.ready)).toBeVisible();
    }
    await expect(page.locator(
        visible === '.recipe-console' ? '.app-shell' : '.recipe-console'
    )).toHaveCount(0);
    await context.close();
    return requestedResources;
}

test('keeps one lazy experience mounted without loading the other experience', async ({ browser }) => {
    const recipeScripts = await coldEntry(
        browser,
        '/',
        '.recipe-console',
        { authenticated: true }
    );
    expect(recipeScripts.some((url) => url.includes('legacy-experience')))
        .toBe(false);

    for (
        const legacyUrl of [
            '/?provider=simulated&experience=legacy',
            '/?provider=simulated&tab=monitor'
        ]
    ) {
        const legacyScripts = await coldEntry(browser, legacyUrl, '.app-shell');
        expect(legacyScripts.some((url) => url.includes('recipe-console-app')))
            .toBe(false);
    }
});

test('scrubs an explicit Recipe Console URL even while the login gate delays lazy loading', async ({ page }) => {
    const experienceResources: string[] = [];
    page.on('request', (request) => {
        if (request.resourceType() === 'script' || request.resourceType() === 'stylesheet') {
            experienceResources.push(request.url());
        }
    });
    await page.goto(
        '/?provider=browser-rallar&v=1&experience=recipe-console&view=execute' +
            '&controlToken=query-secret' +
            '&controlUrl=wss%3A%2F%2Fcontrol.test%2Fcontrol%3Ftoken%3Dnested-secret' +
            '#TOKEN=fragment-secret&trace=keep'
    );

    await expect(page.getByRole('heading', { name: 'Rallar Server Login' }))
        .toBeVisible();
    const url = new URL(page.url());
    expect([...url.searchParams.keys()].map((key) => key.toLowerCase()))
        .not.toEqual(expect.arrayContaining(['controltoken', 'controlurl']));
    expect(url.hash).toBe('#trace=keep');
    expect(url.href).not.toContain('query-secret');
    expect(url.href).not.toContain('nested-secret');
    expect(url.href).not.toContain('fragment-secret');
    await expect(page.locator('.recipe-console')).toHaveCount(0);
    expect(experienceResources.some((url) => url.includes('recipe-console-app')))
        .toBe(false);
});

test('does not auto-consume a Recipe Console ticket at a URL-selected API origin', async ({ context, page }) => {
    const untrustedRequests: string[] = [];
    await context.route('http://127.0.0.1:5998/**', async (route) => {
        untrustedRequests.push(`${route.request().method()} ${route.request().url()}`);
        await route.fulfill({
            status: 500,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify({ error: 'Untrusted endpoint should not be called.' })
        });
    });

    await page.goto(
        '/?provider=browser-rallar&v=1&experience=recipe-console&view=execute' +
            '&apiBaseUrl=http%3A%2F%2F127.0.0.1%3A5998' +
            '#agentSessionTicket=victim-one-time-ticket'
    );
    await page.waitForTimeout(250);

    expect(untrustedRequests).toEqual([]);
    await expect(page.getByRole('heading', { name: 'Rallar Server Login' }))
        .toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
    await page.evaluate(() => {
        history.pushState(null, '', '/?provider=browser-rallar&experience=legacy');
        dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.waitForTimeout(250);
    expect(untrustedRequests).toEqual([]);
});

test('uses no foreign endpoint of the link when legacy transitions to Recipe Console', async ({ context, page }) => {
    const controlAuthorizations: Array<string | null> = [];
    const brokerAuthorizations: Array<string | null> = [];
    await context.addInitScript(() => {
        localStorage.setItem(
            'auth.session',
            JSON.stringify({
                clientId: 'victim-client',
                sessionId: 'victim-session',
                username: 'victim',
                accessToken: 'victim-primary-session-token',
                expiresAtEpochMs: 4_000_000_000_000
            })
        );
    });
    await context.route('https://untrusted-control.test/**', async (route) => {
        const authorization = route.request().headers().authorization ?? null;
        controlAuthorizations.push(authorization);
        await route.fulfill({
            status: authorization ? 200 : 401,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify(
                authorization
                    ? { runs: [], distributedRuns: [] }
                    : { error: 'Operator token required.' }
            )
        });
    });
    await context.route('https://untrusted-api.test/**', async (route) => {
        brokerAuthorizations.push(route.request().headers().authorization ?? null);
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify({
                tokenType: 'Bearer',
                token: 'brokered-operator-secret',
                issuedAtEpochMs: Date.now(),
                expiresAtEpochMs: Date.now() + 3_600_000,
                ttlMs: 3_600_000
            })
        });
    });

    await page.goto(
        '/?provider=simulated&experience=legacy&workspace=rallar&tab=auth' +
            '&controlUrl=https%3A%2F%2Funtrusted-control.test%2Fcontrol' +
            '&apiBaseUrl=https%3A%2F%2Funtrusted-api.test'
    );
    await expect(page.locator('.app-shell')).toBeVisible();

    await page.evaluate(() => {
        history.pushState(
            {},
            '',
            '/?provider=simulated&v=1&experience=recipe-console&view=execute'
        );
        dispatchEvent(new PopStateEvent('popstate'));
    });

    await expect(page.locator('.recipe-console')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'does not use the controlUrl of its link' }))
        .toBeVisible();
    expect(controlAuthorizations).toEqual([]);
    expect(brokerAuthorizations).toEqual([]);
});

test('proves each production experience static closure without fixture or peer resources', async ({ browser }) => {
    const productionBaseUrl = 'http://127.0.0.1:4176';
    const recipeResources = await coldEntry(
        browser,
        '/?provider=simulated&v=1&experience=recipe-console&view=execute',
        '.recipe-console',
        { baseUrl: productionBaseUrl }
    );
    expect(recipeResources.some((url) => /\/assets\/recipe-console-app-[^/]+\.js$/.test(url))).toBe(true);
    expect(recipeResources.some((url) => /\/assets\/recipe-console-app-[^/]+\.css$/.test(url))).toBe(true);
    expect(recipeResources.some((url) => url.includes('legacy-experience'))).toBe(false);
    expect(recipeResources.some((url) => url.includes('recipe-console-css-isolation'))).toBe(false);

    const legacyResources = await coldEntry(
        browser,
        '/?provider=simulated&experience=legacy&tab=auth',
        '.app-shell',
        { baseUrl: productionBaseUrl }
    );
    expect(legacyResources.some((url) => /\/assets\/legacy-experience-[^/]+\.js$/.test(url))).toBe(true);
    expect(legacyResources.some((url) => /\/assets\/legacy-experience-[^/]+\.css$/.test(url))).toBe(true);
    expect(legacyResources.some((url) => url.includes('recipe-console-app'))).toBe(false);
    expect(legacyResources.some((url) => url.includes('recipe-console-css-isolation'))).toBe(false);
});

test('loads the production Fleet chunk only for the Fleet route', async ({ browser }) => {
    const productionBaseUrl = 'http://127.0.0.1:4176';
    const executeResources = await coldEntry(
        browser,
        '/?provider=simulated&v=1&experience=recipe-console&view=execute',
        '.recipe-console',
        { baseUrl: productionBaseUrl }
    );
    expect(executeResources.some((url) => /\/assets\/FleetWorkspace-[^/]+\.(?:js|css)$/.test(url))).toBe(false);

    const fleetResources = await coldEntry(
        browser,
        '/?provider=simulated&v=1&experience=recipe-console&view=fleet',
        '.recipe-console',
        {
            baseUrl: productionBaseUrl,
            ready: '[data-fleet-workspace]'
        }
    );
    expect(fleetResources.some((url) => /\/assets\/FleetWorkspace-[^/]+\.js$/.test(url))).toBe(true);
    expect(fleetResources.some((url) => /\/assets\/FleetWorkspace-[^/]+\.css$/.test(url))).toBe(true);
    expect(fleetResources.some((url) => url.includes('legacy-experience')))
        .toBe(false);
});

test('loads the real production Analyze worker only on import and paints pending before start', async ({ browser }) => {
    const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:4176'
    });
    await installRecipeConsoleAnalyzeFixture(context);
    await context.addInitScript(() => {
        const tracked = window as typeof window & {
            __analyzeWorkerProtocol?: string[];
        };
        tracked.__analyzeWorkerProtocol = [];
        const NativeWorker = Worker;
        class TrackedWorker extends NativeWorker {
            constructor(url: string | URL, options?: WorkerOptions) {
                super(url, options);
                this.addEventListener('message', (event: MessageEvent<AnalyzeWorkerResponse>) => {
                    tracked.__analyzeWorkerProtocol?.push(`response:${event.data.type}`);
                });
            }

            override postMessage(message: AnalyzeWorkerRequest, transfer?: Transferable[]): void;
            override postMessage(message: AnalyzeWorkerRequest, options?: StructuredSerializeOptions): void;
            override postMessage(
                message: AnalyzeWorkerRequest,
                transferOrOptions?: Transferable[] | StructuredSerializeOptions
            ): void {
                if (message.type === 'start') {
                    const pending = document.querySelector<HTMLElement>(
                        '[data-analyze-workspace]'
                    )?.dataset.analyzePendingPainted;
                    tracked.__analyzeWorkerProtocol?.push(`request:start:pending=${pending}`);
                }
                if (Array.isArray(transferOrOptions)) {
                    super.postMessage(message, transferOrOptions);
                }
                else {
                    super.postMessage(message, transferOrOptions);
                }
            }
        }
        Object.defineProperty(window, 'Worker', {
            configurable: true,
            value: TrackedWorker
        });
    });
    const page = await context.newPage();
    const workerUrls: string[] = [];
    const resources: string[] = [];
    page.on('worker', (worker) => workerUrls.push(worker.url()));
    page.on('request', (request) => resources.push(request.url()));

    await page.goto(ANALYZE_ROUTE);
    await expect(page.locator('[data-analyze-workspace]')).toBeVisible();
    expect(workerUrls).toEqual([]);
    expect(resources.some((url) => /analyze-artifact\.worker-[^/]+\.js$/.test(url)))
        .toBe(false);

    await chooseAnalyzeFiles(page, createAnalyzeLooseFiles());
    await expect(page.locator('[data-artifact-status]')).toHaveText('Artifact ready');
    await expect.poll(() => workerUrls.some((url) => /\/assets\/analyze-artifact\.worker-[^/]+\.js$/.test(url))).toBe(
        true
    );
    expect(resources.some((url) => /analyze-worker-client-[^/]+\.js$/.test(url)))
        .toBe(true);
    const protocol = await page.evaluate(() =>
        (
            window as typeof window & { __analyzeWorkerProtocol?: string[]; }
        ).__analyzeWorkerProtocol ?? []
    );
    expect(protocol).toEqual(expect.arrayContaining([
        'response:accepted',
        'request:start:pending=true',
        'response:complete'
    ]));
    expect(protocol.indexOf('response:accepted')).toBeLessThan(
        protocol.indexOf('request:start:pending=true')
    );
    expect(protocol.indexOf('request:start:pending=true')).toBeLessThan(
        protocol.indexOf('response:complete')
    );
    await context.close();
});

test('loads production History with Tune and retention only after Preview', async ({ browser }) => {
    const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:4176'
    });
    await installRecipeConsoleTuneFixture(context, { retention: 'ready' });
    const page = await context.newPage();
    const resources: string[] = [];
    page.on('request', (request) => {
        if (['script', 'stylesheet'].includes(request.resourceType())) {
            resources.push(request.url());
        }
    });
    await page.goto(
        '/?provider=simulated&v=1&experience=recipe-console&view=execute'
    );
    await expect(page.locator('.recipe-console')).toBeVisible();
    expect(resources.some((url) => /TuneWorkspace-[^/]+\.(?:js|css)$/.test(url)))
        .toBe(false);
    expect(resources.some((url) => /control-retention-api-[^/]+\.js$/.test(url)))
        .toBe(false);

    await page.getByRole('button', { name: 'Tune', exact: true }).click();
    await expect(page.locator('[data-history-workspace]')).toBeVisible();
    expect(resources.some((url) => /TuneWorkspace-[^/]+\.js$/.test(url))).toBe(true);
    expect(resources.some((url) => /control-retention-api-[^/]+\.js$/.test(url)))
        .toBe(false);

    await page.getByRole('button', {
        name: 'Preview cleanup',
        exact: true
    }).click();
    await expect.poll(() => resources.some((url) => /control-retention-api-[^/]+\.js$/.test(url))).toBe(true);
    await context.close();
});

for (
    const baseUrl of [
        'http://127.0.0.1:5176',
        'http://127.0.0.1:4176'
    ] as const
) {
    test(`scrubs Recipe Console secrets before its lazy script request at ${baseUrl}`, async ({ browser }) => {
        const context = await browser.newContext();
        const page = await context.newPage();
        let hrefAtLazyRequest: string | undefined;
        await page.route('**/*recipe-console-app*', async (route) => {
            if (
                hrefAtLazyRequest === undefined &&
                route.request().resourceType() === 'script'
            ) {
                hrefAtLazyRequest = page.url();
            }
            await route.continue();
        });
        const url = new URL('/', baseUrl);
        url.search = new URLSearchParams({
            provider: 'simulated',
            v: '1',
            experience: 'recipe-console',
            view: 'execute',
            futureField: 'keep',
            TOKEN: 'query-secret',
            CONTROLURL: 'wss://control.test/control?token=nested-secret'
        }).toString();
        url.hash = new URLSearchParams({
            agentSessionTicket: 'fragment-secret',
            trace: 'keep'
        }).toString();

        await page.goto(url.href);
        await expect(page.locator('.recipe-console')).toBeVisible();

        expect(hrefAtLazyRequest).toBeDefined();
        const captured = new URL(hrefAtLazyRequest ?? url.href);
        expect(captured.searchParams.get('futureField')).toBe('keep');
        expect([...captured.searchParams.keys()].map((key) => key.toLowerCase()))
            .not.toEqual(expect.arrayContaining(['token', 'controlurl']));
        expect(captured.hash).toBe('#trace=keep');
        expect(captured.href).not.toContain('query-secret');
        expect(captured.href).not.toContain('nested-secret');
        expect(captured.href).not.toContain('fragment-secret');
        await context.close();
    });
}
