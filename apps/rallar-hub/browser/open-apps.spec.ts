import { expect, test } from '@playwright/test';

const destinations = [
    { name: 'Rallar Table', href: 'https://rallar-table.intact-software-systems.workers.dev/' },
    { name: 'Relic Hunters', href: 'https://relic-hunters-v1.intact-software-systems.workers.dev/' }
];

test('open both apps and return to the directory with scripts and APIs unavailable', async ({ page, baseURL, hasTouch }) => {
    const unexpected: string[] = [];
    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const destination = destinations.find((app) => app.href === url.href);
        if (destination && request.isNavigationRequest()) {
            return route.fulfill({ contentType: 'text/html', body: `<h1>${destination.name}</h1>` });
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
    await expect(page.getByRole('link')).toHaveCount(destinations.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    for (const { name, href } of destinations) {
        await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
        const link = page.getByRole('link', { name: `Open ${name}`, exact: true });
        await expect(link).toBeVisible();
        if (hasTouch) {
            await link.tap();
        }
        else {
            for (let tab = 0; tab < destinations.length; tab++) {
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
