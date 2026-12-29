import {
    expect,
    test,
    type Page
} from '@playwright/test';

async function host(page: Page) {
    await page.goto('/');
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
}

async function join(page: Page, invitation: string) {
    await page.goto(invitation);
    await page.getByLabel('Display name').fill('Bea');
    await page.getByRole('button', { name: 'Join Game Night' }).click();
    await expect(page.getByText('You joined as a guest.')).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
}

async function takeSeat(page: Page, activity: string) {
    await page.getByRole('button', { name: 'Play ' + activity }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByRole('button', { name: 'Open ' + activity })).toBeEnabled();
}

test('players return to one verified result, release the table and hand over hosting', async ({ browser, page }) => {
    const guest = await browser.newPage({ viewport: { width: 375, height: 700 } });
    await host(page);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue());
    await takeSeat(page, 'Checkers');
    await takeSeat(guest, 'Checkers');
    await guest.reload();
    for (const player of [page, guest]) {
        await player.getByRole('button', { name: 'Open Checkers' }).click();
        await expect(player.getByRole('link', { name: 'Return to Game Night' })).toBeVisible();
        expect(new URL(player.url()).hash).toBe('');
        expect(new URL(player.url()).pathname).toBe('/checkers-court');
    }
    await Promise.race([page, guest].map((player) => player.getByText('Your turn', { exact: true }).waitFor()));
    const [winner, loser] = await page.getByText('Your turn', { exact: true }).isVisible()
        ? [page, guest]
        : [guest, page];
    await winner.getByRole('button', { name: /^c3 / }).click();
    await winner.getByRole('button', { name: /^d4 / }).click();
    await expect(loser.getByText('Your turn', { exact: true })).toBeVisible();
    await loser.getByRole('button', { name: 'Resign', exact: true }).click();
    await loser.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(winner.getByText('You won')).toBeVisible();
    for (const player of [winner, loser]) {
        await player.getByRole('link', { name: 'Return to Game Night' }).click();
        await expect(player.getByText('2 of 2 seats taken')).toBeVisible();
    }
    await page.getByRole('button', { name: 'Collect Checkers result' }).click();
    await expect(winner.getByText('Evening points · 1')).toBeVisible();
    await expect(loser.getByText('Evening points · 0')).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Release Checkers' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Release Checkers' }).click();
    await expect(guest.getByText('0 of 2 seats taken')).toBeVisible();
    await page.getByRole('button', { name: /Offer hosting to Bea/ }).click();
    await guest.getByRole('button', { name: 'Accept hosting' }).click();
    await expect(page.getByText('You joined as a guest.')).toBeVisible();
    await guest.reload();
    await expect(guest.getByText('You are hosting.')).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Close Game Night' })).toBeVisible();
    await guest.close();
});

test('history traversal and reload cannot reactivate a departed Checkers player', async ({ page }) => {
    await host(page);
    await takeSeat(page, 'Checkers');
    await page.getByRole('button', { name: 'Open Checkers' }).click();
    await page.getByRole('link', { name: 'Return to Game Night' }).click();
    await expect(page.getByRole('button', { name: 'Open Checkers' })).toBeEnabled();
    await page.goBack();
    await expect(page.getByText('Open Checkers from your Game Night seat.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Open Checkers from your Game Night seat.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resign' })).toHaveCount(0);
});

test('a host reopening an unverified link keeps the original invitation and name', async ({ page }) => {
    await host(page);
    await page.getByText('Invite players').click();
    const original = await page.getByLabel('Private link').inputValue();
    const link = new URL(original);
    const fields = new URLSearchParams(link.hash.slice(1));
    const secret = fields.get('join')!;
    fields.set('join', (secret.startsWith('a') ? 'b' : 'a') + secret.slice(1));
    link.hash = fields.toString();
    await page.goto('about:blank');
    await page.goto(link.href);
    await page.getByLabel('Display name').fill('Bea');
    await page.getByRole('button', { name: 'Join Game Night' }).click();
    await expect(page.getByText('You are hosting.')).toBeVisible();
    await page.getByText('Invite players').click();
    expect.soft(await page.getByLabel('Private link').inputValue() === original).toBe(true);
    await expect(page.getByText('Alex', { exact: true })).toBeVisible();
});

test('an invitation opened in the running lobby replaces it with the join form', async ({ page }) => {
    await host(page);
    await page.getByText('Invite players').click();
    await page.goto(await page.getByLabel('Private link').inputValue());
    await expect.poll(() => !new URL(page.url()).hash).toBe(true);
    await expect(page.getByRole('button', { name: 'Join Game Night' })).toBeVisible();
});

test('a court return in the running app restores the selected lobby', async ({ page }) => {
    await host(page);
    await page.getByText('Invite players').click();
    const link = new URL(await page.getByLabel('Private link').inputValue());
    const groupId = new URLSearchParams(link.hash.slice(1)).get('groupId')!;
    await page.goto('about:blank');
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Host Game Night' })).toBeVisible();
    await page.goto('/#returnCourt=' + encodeURIComponent(groupId));
    await expect.poll(() => !new URL(page.url()).hash).toBe(true);
    await expect(page.getByText('You are hosting.')).toBeVisible();
});

test('a return without saved access can start over from Home', async ({ page }) => {
    await page.goto('/#returnCourt=missing');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('link', { name: 'Home' }).click();
    await expect(page.getByRole('button', { name: 'Host Game Night' })).toBeVisible();
});

test('a failed first lobby read reports an error and can reconnect', async ({ page }) => {
    await page.route('**/event', (route) => route.fulfill({ status: 503 }));
    await host(page);
    await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.unroute('**/event');
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByText('You are hosting.')).toBeVisible();
});

test('a guest can retry when presence fails after invitation redemption', async ({ browser, page }) => {
    await host(page);
    await page.getByText('Invite players').click();
    const guest = await browser.newPage();
    await guest.goto(await page.getByLabel('Private link').inputValue());
    await guest.getByLabel('Display name').fill('Bea');
    const presence = '**/groups/*/sessions/*/requests/*';
    await guest.route(presence, (route) => route.fulfill({ status: 403 }));
    await guest.getByRole('button', { name: 'Join Game Night' }).click();
    await expect(guest.getByRole('alert')).toBeVisible();
    await guest.unroute(presence);
    await guest.getByRole('button', { name: 'Join Game Night' }).click();
    await expect(guest.getByText('You joined as a guest.')).toBeVisible();
    await guest.close();
});
