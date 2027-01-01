import {
    expect,
    test,
    type Page
} from '@playwright/test';

// A page that a service worker controls can send a request past page.route, and these tests cut requests off.
test.use({ trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block' });
test.skip(process.env.TABLE_PARTIES === 'false', 'Party hosting disabled');

const creation = '**/temporary-rooms/requests/*';

async function submitParty(page: Page, name: string) {
    await page.getByRole('button', { name: 'Host party' }).click();
    await page.getByLabel('Party name').fill(name);
    await page.getByRole('button', { name: 'Create party' }).click();
}

test('a lost creation reply requires the host to confirm the saved party before replay after reload', async ({ page }) => {
    await page.goto('/');
    const original = page.waitForRequest(creation);
    await page.route(creation, async (route) => {
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort();
    }, { times: 1 });
    await submitParty(page, 'Blue house');
    const first = await original;
    await expect(page.getByRole('alert')).toBeVisible();
    await page.reload();

    let replayed = false;
    await page.route(creation, (route) => {
        replayed = true;
        return route.continue();
    });
    await submitParty(page, 'Red house');
    await expect.poll(async () => replayed || await page.getByRole('alert').isVisible()).toBe(true);
    expect(replayed).toBe(false);
    await expect(page.getByRole('alert')).toContainText('Blue house');
    const replay = page.waitForRequest(creation);
    await page.getByRole('button', { name: 'Retry' }).click();
    const retried = await replay;
    expect(retried.url() === first.url() && retried.postData() === first.postData()).toBe(true);
    await expect(page.getByRole('heading', { name: 'Blue house' })).toBeVisible();
});

test('retrying an interrupted party cannot create another after a second tab recovers it', async ({ page, context }) => {
    await page.goto('/');
    await page.route(creation, (route) => route.abort(), { times: 1 });
    await submitParty(page, 'Blue house');
    await expect(page.getByRole('alert')).toContainText('Blue house');
    const other = await context.newPage();
    await other.goto('/');
    await submitParty(other, 'Blue house');
    await other.getByRole('button', { name: 'Retry' }).click();
    await expect(other.getByRole('heading', { name: 'Blue house' })).toBeVisible();
    let sent = false;
    await page.route(creation, (route) => {
        sent = true;
        return route.abort();
    });
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('alert')).toContainText('no longer pending');
    expect(sent).toBe(false);
    await other.close();
});
