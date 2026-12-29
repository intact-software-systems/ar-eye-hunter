import { expect, test } from '@playwright/test';

test('a keyboard visitor can read the recipe and inspect the published evidence without scripts', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Read the recipe' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Connect two browsers' })).toBeVisible();
    await page.getByRole('link', { name: 'Inspect source' }).click();
    await expect(page).toHaveURL(/\/connect\/#source$/);
    await expect(page.getByLabel('TypeScript channel configuration')).toContainText('room<Pose>');
    await page.getByRole('link', { name: 'Verify behavior' }).click();
    await expect(page.getByLabel('Test commands')).toBeInViewport();
    await page.reload();
    await expect(page.getByLabel('Test commands')).toContainText('room-session-live-channel.test.ts');
});

test('source links resolve locally on a phone and unknown pages return 404', async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const route of ['/', '/connect/']) {
        await page.goto(route);
        const links = await page.locator('a').evaluateAll((anchors) =>
            anchors.map((anchor) => anchor.getAttribute('href'))
        );
        for (const link of links) {
            if (!link) {
                throw new Error('Missing link');
            }
            const target = new URL(link, new URL(route, page.url()));
            if (target.origin !== new URL(page.url()).origin) {
                expect([
                    'https://rallar-table.intact-software-systems.workers.dev/',
                    'https://rallar-hub.intact-software-systems.workers.dev/'
                ]).toContain(target.href);
                continue;
            }
            if (target.pathname.endsWith('.md')) {
                continue;
            }
            await page.goto(target.href);
            await expect(page.locator(target.hash || 'h1')).toHaveCount(1);
        }
    }
    expect((await request.get('/connect/unknown/')).status()).toBe(404);
});

test('a plain client can find the same public lesson, revision and checks in every format', async ({ request }) => {
    const root = await request.get('/');
    expect(await root.text()).toContain('href="/agents/"');
    const agents = await request.get('/agents/');
    expect(await agents.text()).toContain('href="/examples.json"');
    const index = await request.get('/examples.json');
    expect(index.headers()['content-type']).toContain('application/json');
    const [lesson] = await index.json();
    expect(lesson.canonical).toBe('https://rallar-platform.intact-software-systems.workers.dev/connect/');
    expect(lesson.verify).toBe(lesson.canonical + '#verify');
    const markdown = await request.get(new URL(lesson.markdown).pathname);
    expect(markdown.headers()['content-type']).toContain('text/markdown');
    for (const response of [await request.get('/connect/'), markdown]) {
        const body = await response.text();
        for (
            const fact of [lesson.task, lesson.revision, 'Node 26', 'superseded', 'room-session-live-channel.test.ts']
        ) {
            expect(body).toContain(fact);
        }
    }
    expect(await (await request.get('/sitemap.xml')).text()).toContain(lesson.canonical);
    expect(await (await request.get('/robots.txt')).text()).toContain('sitemap.xml');
    for (const missing of ['/private.md', '/examples/private.json', '/agents/missing/']) {
        expect((await request.get(missing)).status()).toBe(404);
    }
});

test('the Table explanation opens only public roots, independent of the current session', async ({ page }) => {
    await page.goto('/connect/?room=private#table');
    await expect(page.getByRole('heading', { name: 'How two players meet at Rallar Table' })).toBeInViewport();
    for (
        const [name, href] of [
            ['Open Rallar Table', 'https://rallar-table.intact-software-systems.workers.dev/'],
            ['All apps', 'https://rallar-hub.intact-software-systems.workers.dev/']
        ]
    ) {
        const link = page.getByRole('link', { name, exact: true });
        if (name === 'All apps' && !await link.count()) {
            continue;
        }
        await page.route(href, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>' + name + '</h1>' }));
        await link.click();
        await expect(page).toHaveURL(href);
        await page.goBack();
    }
});
