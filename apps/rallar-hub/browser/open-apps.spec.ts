import { expect, test } from '@playwright/test';

import type { PublicApp } from '../../../scripts/public-apps/read-public-apps.ts';

const destinations = [
    { name: 'AR Eye Hunter', href: 'https://ar-eye-hunter.intact-software-systems.workers.dev/' },
    { name: 'Grumpy Town', href: 'https://grumpy-town.intact-software-systems.workers.dev/' },
    { name: 'Fjordfall', href: 'https://fjordfall.intact-software-systems.workers.dev/' },
    { name: 'Dropworks', href: 'https://dropworks.intact-software-systems.workers.dev/' },
    { name: 'Rallar Table', href: 'https://rallar-table.intact-software-systems.workers.dev/' },
    { name: 'Relic Hunters', href: 'https://relic-hunters-v1.intact-software-systems.workers.dev/' }
];

test('open each app and return to the directory with scripts and APIs unavailable', async ({ page, baseURL, hasTouch, request: client }) => {
    const catalog = await client.get('/catalog.json');
    expect(catalog.headers()['content-type']).toContain('application/json');
    const published: PublicApp[] = await catalog.json();
    expect(published).toEqual(expect.arrayContaining(destinations.map((item) => expect.objectContaining(item))));
    const unexpected: string[] = [];
    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const destination = destinations.find((app) => app.href === url.href);
        if (
            (destination || url.href === 'https://rallar-platform.intact-software-systems.workers.dev/') &&
            request.isNavigationRequest()
        ) {
            return route.fulfill({
                contentType: 'text/html',
                body: `<h1>${destination?.name ?? 'Rallar Platform'}</h1>`
            });
        }
        if (url.origin === baseURL && !url.pathname.startsWith('/api')) {
            if (request.resourceType() === 'image' && hasTouch) {
                return route.abort();
            }
            if (['document', 'stylesheet', 'image'].includes(request.resourceType())) {
                return route.continue();
            }
        }
        unexpected.push(url.href);
        return route.abort();
    });

    await page.goto('/');
    await expect(page.getByRole('link', { name: /^Open / })).toHaveCount(published.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    for (const { key, name, href, description } of published) {
        expect(await page.locator('article.' + key + ' p').innerText()).toBe(description);
        await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
        const link = page.getByRole('link', { name: `Open ${name}`, exact: true });
        await expect(link).toBeVisible();
        if (hasTouch) {
            await link.tap();
        }
        else {
            for (let tab = 0; tab <= published.length; tab++) {
                await page.keyboard.press('Tab');
                if (await link.evaluate((element) => element === document.activeElement)) {
                    break;
                }
            }
            await expect(link).toBeFocused();
            await page.keyboard.press('Enter');
        }
        await expect(page).toHaveURL(href);
        await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL('/');
    }
    expect(unexpected).toEqual([]);
});

test('only a published Platform lesson adds a public Table explanation to HTML and JSON', async ({ page, request }) => {
    const apps: (PublicApp & { readonly howItWorks?: string; })[] = await (await request.get('/catalog.json')).json();
    const table = apps.find(({ key }) => key === 'rallar-table');
    const platform = apps.find(({ key }) => key === 'rallar-platform');
    await page.goto('/?room=private#invite');
    const link = page.getByRole('link', { name: 'How it works' });
    if (!platform || !table) {
        await expect(link).toHaveCount(0);
        expect(table?.howItWorks).toBeUndefined();
        return;
    }
    const lesson = platform.href + 'connect/#table';
    expect(table.howItWorks).toBe(lesson);
    await page.route(
        platform.href + 'connect/',
        (route) => route.fulfill({ contentType: 'text/html', body: '<h1 id="table">Table</h1>' })
    );
    await link.click();
    await expect(page).toHaveURL(lesson);
});
