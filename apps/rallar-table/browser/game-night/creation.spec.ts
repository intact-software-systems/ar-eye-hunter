import { expect, test } from '@playwright/test';

import { copyInvitation, createGameNight, openInvitation } from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a lost creation response keeps the original host, game and tables visible before retrying changed choices', async ({ page, browser }) => {
    const creation = '**/guest-events/requests/*';
    const first = page.waitForRequest(creation);
    let attempts = 0;
    await page.route(creation, async (route) => {
        attempts++;
        if (attempts > 1) {
            return route.continue();
        }
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        await route.abort();
    });
    await createGameNight(page, 2, 'battleship');
    const original = await first;
    const pending = page.getByRole('alert');
    await expect(pending).toContainText(/Battleship.*Alex.*two tables/i);

    await page.reload();
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByLabel('Display name').fill('Bea');
    await expect(page.getByRole('checkbox', { name: 'Two tables' })).not.toBeChecked();
    await page.getByRole('button', { name: /^Create/ }).click();
    await expect(pending).toContainText(/Battleship.*Alex.*two tables/i);
    expect(attempts).toBe(1);
    const replay = page.waitForRequest(creation);
    await page.getByRole('button', { name: /Retry/ }).click();
    const retried = await replay;
    expect(retried.url() === original.url() && retried.postData() === original.postData()).toBe(true);
    await expect(page.getByText(/Table 2.*Battleship/)).toBeVisible();

    const visitor = await browser.newPage();
    await openInvitation(visitor, await copyInvitation(page));
    await expect(visitor.getByText(/Battleship evening started by Alex/)).toBeVisible();
    await visitor.close();
});

for (const state of ['cleared', 'replaced']) {
    test(`Retry refuses a request ${state} by another tab`, async ({ page, context }) => {
        const creation = '**/guest-events/requests/*';
        const other = await context.newPage();
        await page.route(creation, async (route) => {
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            await route.abort();
        }, { times: 1 });
        await createGameNight(page);
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
        await createGameNight(other);
        await expect(other.getByRole('button', { name: 'Copy link' })).toBeVisible();
        if (state === 'replaced') {
            await other.getByRole('button', { name: 'Back to library' }).click();
            await expect(other.getByRole('button', { name: 'Host Game Night' })).toBeVisible();
            await other.route(creation, (route) => route.abort(), { times: 1 });
            await createGameNight(other);
            await expect(other.getByRole('button', { name: 'Retry' })).toBeVisible();
        }

        let sent = false;
        await page.route(creation, (route) => {
            sent = true;
            return route.continue();
        });
        await page.getByRole('button', { name: 'Retry' }).click();
        await expect.poll(async () => sent || await page.getByText(/no longer pending/).isVisible()).toBe(true);
        expect(sent).toBe(false);
        await expect(page.getByRole('button', { name: 'Retry' })).toBeHidden();
        if (state === 'replaced') {
            await other.getByRole('button', { name: 'Retry' }).click();
            await expect(other.getByRole('button', { name: 'Copy link' })).toBeVisible();
        }
    });
}
