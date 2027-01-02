import { expect, test, type Page } from '@playwright/test';

import { letPeopleFind } from '../../../apps/rallar-table/browser/game-night/gathering/households.ts';
import { play } from '../../../apps/rallar-table/browser/players.ts';
import { apiServer } from '../../../apps/rallar-table/playwright.config.ts';
import { failOnPagePolicyRefusal } from '../page-headers/page-policy.ts';

const home = '192.0.2.31';
const elsewhere = '192.0.2.32';

test.use({ viewport: { width: 375, height: 730 } });
test.skip(process.env.TABLE_NEARBY === 'false', 'Requires nearby discovery');

test('friends on one connection find a private table that its host made visible, and nobody elsewhere does', async ({ browser }) => {
    test.setTimeout(150_000);
    const [host, visitor, stranger] = await Promise.all([home, home, elsewhere].map(async (address) => {
        const page = await browser.newPage({ extraHTTPHeaders: { 'x-forwarded-for': address } });
        failOnPagePolicyRefusal(page);
        return page;
    }));
    await host.goto('/');
    await expect(host.getByRole('button', { name: /Host Game Night|Host party/ })).toHaveCount(0);
    await hostPrivateTable(host);
    await lookNearby(visitor);
    await lookNearby(stranger);
    await expect(visitor.getByText(/No tables nearby yet/)).toBeVisible();

    await letPeopleFind(host, 'table', 'Green sofa');
    await visitor.getByRole('button', { name: /Green sofa/ }).click({ timeout: 15_000 });
    await visitor.getByLabel('Display name').fill('Bea');
    await visitor.getByRole('button', { name: 'Request to join' }).click();
    await host.getByRole('button', { name: /^Decline Bea/ }).click();
    await expect(visitor.getByText('The host declined your request.')).toBeVisible({ timeout: 15_000 });

    await visitor.getByRole('button', { name: /Green sofa/ }).click({ timeout: 15_000 });
    await visitor.getByLabel('Display name').fill('Bea');
    await visitor.getByRole('button', { name: 'Request to join' }).click();
    const code = await visitor.getByRole('paragraph').filter({ hasText: 'Bea' }).getByRole('code').innerText();
    await host.getByRole('button', { name: 'Approve Bea ' + code, exact: true }).click();
    await expect(visitor.getByRole('button', { name: 'Ready' })).toBeVisible({ timeout: 30_000 });
    await expect(visitor.getByRole('heading', { name: 'People nearby' })).toHaveCount(0);
    await expect(stranger.getByText(/No tables nearby yet/)).toBeVisible();
    await expect(stranger.getByRole('button', { name: /Green sofa/ })).toHaveCount(0);
    await stranger.close();

    await visitor.reload();
    await visitor.getByRole('button', { name: 'Ready' }).click({ timeout: 30_000 });
    await host.getByRole('button', { name: 'Ready' }).click();
    await play(host, ['a3', 'b4']);
    await expect(visitor.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 30_000 });
    await visitor.close();
    await host.close();
});

test('a visitor whose host leaves the waiting screen is told, and the table leaves the list', async ({ browser }) => {
    test.setTimeout(90_000);
    const connection = { extraHTTPHeaders: { 'x-forwarded-for': '192.0.2.33' } };
    const host = await browser.newPage(connection);
    const visitor = await browser.newPage(connection);
    await host.goto('/');
    await hostPrivateTable(host);
    await letPeopleFind(host, 'table', 'Blue chair');
    await lookNearby(visitor);
    await visitor.getByRole('button', { name: /Blue chair/ }).click();
    await visitor.getByLabel('Display name').fill('Cam');
    await visitor.getByRole('button', { name: 'Request to join' }).click();
    await expect(host.getByRole('button', { name: /^Approve Cam/ })).toBeVisible();

    await host.reload();
    await expect(host.getByText(/This table is hidden/)).toBeVisible({ timeout: 30_000 });
    await expect(visitor.getByText(/This request is no longer available/)).toBeVisible({ timeout: 75_000 });
    await expect(visitor.getByText(/No tables nearby yet/)).toBeVisible();
    await visitor.close();
    await host.close();
});

async function hostPrivateTable(host: Page) {
    await host.getByRole('button', { name: /(?<!Chinese )Checkers\b/ }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    await host.getByRole('button', { name: 'Host private table' }).click();
    await expect(host.getByText('This table is hidden. Only people with the link can join.'))
        .toBeVisible({ timeout: 30_000 });
}

/** The page asks the API itself: a request that the page's own origin relays has no network. */
async function lookNearby(page: Page) {
    await page.goto('/');
    const search = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/nearby'));
    await page.getByRole('button', { name: 'Find nearby' }).click();
    expect(new URL((await search).url()).origin).toBe(new URL(apiServer.url).origin);
}
