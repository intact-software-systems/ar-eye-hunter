import { expect, test } from '@playwright/test';

const table = 'https://rallar-table.intact-software-systems.workers.dev/';
const relic = 'https://relic-hunters-v1.intact-software-systems.workers.dev/';
const eye = 'https://ar-eye-hunter.intact-software-systems.workers.dev/';

test(
    'anonymous discovery stays local, launches only approved roots and restores the filtered link',
    async ({ page }, testInfo) => {
        const unexpected: string[] = [];
        page.on('websocket', (socket) => unexpected.push(socket.url()));
        await page.route('**/*', async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.href === table || url.href === relic || url.href === eye) {
                expect(request.headers().referer).toBeUndefined();
                return route.fulfill({ contentType: 'text/html', body: 'Game landing page' });
            }
            if (
                url.origin !== testInfo.project.use.baseURL ||
                // The tab icon is the only request of type "other".
                !['document', 'script', 'stylesheet', 'image', 'other'].includes(request.resourceType())
            ) {
                unexpected.push(url.href);
                return route.abort();
            }
            return route.continue();
        });
        await page.goto('/?redirect=https://example.org&token=private');
        await expect(page.getByRole('link', { name: 'Open Table' })).toHaveAttribute('href', table);
        await expect(page.getByRole('link', { name: 'Open Relic Hunters' })).toHaveAttribute('href', relic);
        for (const title of ['Checkers', 'Relic Hunters', 'Hearts', 'Trivia']) {
            const game = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title }) });
            await game.scrollIntoViewIfNeeded();
            await expect.poll(() => game.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
                .toBeGreaterThan(0);
        }
        await page.screenshot({ path: testInfo.outputPath('discover.png'), fullPage: true });
        const search = page.getByRole('searchbox');
        await expect(page.getByRole('heading', { name: 'Checkers' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Relic Hunters', exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await search.fill('nothing here');
        await expect(page.getByText('No games found')).toBeVisible();
        await page.getByRole('button', { name: 'Clear search' }).click();
        await expect(search).toBeFocused();

        for (
            const [filter, label, href] of [['CHECK', 'Open Table', table], ['relic', 'Open Relic Hunters', relic], [
                'eye',
                'Open AR Eye Hunter',
                eye
            ]]
        ) {
            await search.fill(filter);
            await expect(page.getByRole('article')).toHaveCount(1);
            await expect(page).toHaveURL('/?q=' + filter);
            const launch = page.getByRole('link', { name: label });
            if (testInfo.project.use.hasTouch) {
                await launch.tap();
            }
            else {
                await search.press('Tab');
                await expect(launch).toBeFocused();
                await page.keyboard.press('Enter');
            }
            await expect(page).toHaveURL(href);
            await page.goBack();
            await expect(search).toHaveValue(filter);
            await expect(launch).toBeFocused();
        }
        expect(unexpected).toEqual([]);
    }
);

test('a disabled app and failed artwork leave descriptions and the other action available', async ({ page }) => {
    await page.route(/\.(png|webp)$/, (route) => route.abort());
    await page.goto('http://127.0.0.1:5484/');
    const checkers = page.getByRole('article').filter({ hasText: 'Checkers' });
    await expect(checkers).toContainText('Currently unavailable');
    await expect(checkers).toContainText('crown your kings');
    await expect(checkers.getByRole('link')).toHaveCount(0);
    await expect(page.getByRole('article').filter({ hasText: 'AR Eye Hunter' })).toContainText('Currently unavailable');
    await expect(page.getByRole('region', { name: 'AR Eye Hunter tournaments' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open Relic Hunters' })).toHaveAttribute('href', relic);
    await expect(page.locator('img')).toHaveCount(0);
});

test('Back restores the same place in the unfiltered catalogue', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 375, height: 640 });
    await page.route(table, (route) => route.fulfill({ contentType: 'text/html', body: 'Table' }));
    await page.goto('/');
    const launch = page.getByRole('link', { name: 'Open Table' });
    await expect(launch).toBeVisible();
    await page.mouse.wheel(0, 310);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(310);
    if (hasTouch) {
        await launch.tap();
    }
    else {
        await launch.click();
    }
    await expect(page).toHaveURL(table);
    await page.goBack();
    await expect(launch).toBeFocused();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(310);
});

test('jump from discovery to tournaments and return to the games', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Tournaments', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Relic Hunters tournaments' })).toBeInViewport();
    await page.getByRole('link', { name: 'Games', exact: true }).click();
    await expect(page.getByRole('searchbox')).toBeInViewport();
});

for (const path of ['/', '/apps/']) {
    test(`${path} loads a far picture only when its card comes near`, async ({ page }) => {
        // A low window puts the last card beyond the distance at which a browser starts to load a lazy picture.
        await page.setViewportSize({ width: 375, height: 200 });
        await page.goto(path);
        const last = page.getByRole('article').locator('img').last();
        const isLoaded = (picture: HTMLImageElement) => picture.complete && picture.naturalWidth > 0;
        await expect(page.getByRole('article').first()).toBeVisible();
        await page.waitForLoadState('load');
        expect(await last.evaluate(isLoaded)).toBe(false);
        await last.scrollIntoViewIfNeeded();
        await expect.poll(() => last.evaluate(isLoaded)).toBe(true);
    });
}
