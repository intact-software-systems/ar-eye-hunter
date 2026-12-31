import { expect, test } from '@playwright/test';

import type { PublicApp } from '../../../scripts/public-apps/read-public-apps.ts';

test.use({ javaScriptEnabled: false });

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
    expect(published).toHaveLength(destinations.length);
    expect(published).toEqual(expect.arrayContaining(destinations.map((item) => expect.objectContaining(item))));
    const unexpected: string[] = [];
    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const destination = destinations.find((app) => app.href === url.href);
        if (destination && request.isNavigationRequest()) {
            return route.fulfill({
                contentType: 'text/html',
                body: `<h1>${destination.name}</h1>`
            });
        }
        if (url.origin === baseURL && !url.pathname.startsWith('/api')) {
            if (request.resourceType() === 'image' && hasTouch) {
                return route.abort();
            }
            // The tab icon is the only request of type "other".
            if (['document', 'stylesheet', 'image', 'other'].includes(request.resourceType())) {
                return route.continue();
            }
        }
        unexpected.push(url.href);
        return route.abort();
    });

    await page.goto('/apps/');
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await expect(page.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Open / })).toHaveCount(published.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    for (const [index, { key, name, href, description }] of published.entries()) {
        expect(await page.locator('article.' + key + ' p').innerText()).toBe(description);
        await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
        const link = page.getByRole('link', { name: `Open ${name}`, exact: true });
        await expect(link).toBeVisible();
        if (hasTouch) {
            await link.tap();
        }
        else {
            await page.getByRole('link', { name: 'Apps', exact: true }).focus();
            for (let tab = 0; tab <= index; tab++) {
                await page.keyboard.press('Tab');
            }
            await expect(link).toBeFocused();
            await page.keyboard.press('Enter');
        }
        await expect(page).toHaveURL(href);
        await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL('/apps/');
    }
    expect(unexpected).toEqual([]);
});

test('Apps opens without scripts and never forwards the game query or a guest link', async ({ page }) => {
    await page.goto('/?q=secret#invitation=private');
    await page.getByRole('link', { name: 'Apps', exact: true }).click();
    await expect(page).toHaveURL('/apps/');
    await expect(page.getByRole('link', { name: 'Open Rallar Table' })).toBeVisible();
    await page.getByRole('link', { name: 'Games', exact: true }).click();
    await expect(page).toHaveURL('/');
});

test('suspended and withdrawn apps cannot be launched from the directory', async ({ page, request }) => {
    const origin = 'http://127.0.0.1:5484';
    await page.goto(origin + '/apps/');
    const links = page.getByRole('link', { name: /^Open / });
    await expect(links).toHaveCount(3);
    await expect(page.getByRole('link', { name: 'Open Relic Hunters' })).toBeVisible();
    const catalog = await request.get(origin + '/catalog.json');
    expect(await catalog.text()).not.toMatch(/rallar-table|ar-eye-hunter-v1|dropworks/);
});
