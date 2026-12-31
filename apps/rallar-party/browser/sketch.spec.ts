import { expect, test, type Page } from '@playwright/test';

test('two players share a private sketch and a watcher never receives the word', async ({ page, browser }) => {
    test.setTimeout(220000);
    await page.goto('/');
    if (process.env.VITE_PARTY_SKETCH === 'false') {
        await expect(page.getByRole('button', { name: 'Host Trivia' })).toBeVisible({ timeout: 20000 });
        await expect(page.getByRole('link', { name: 'Sketch' })).toHaveCount(0);
        await page.goto('/sketch');
        await expect(page.getByRole('alert')).toContainText('Sketch is unavailable', { timeout: 20000 });
        return;
    }
    await page.getByRole('link', { name: 'Sketch' }).click({ timeout: 15000 });
    await expect(page.getByText(/Host with a temporary account/)).toBeVisible({ timeout: 20000 });
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Host Sketch' }).click();
    await page.getByText('Invite players').click({ timeout: 30000 });
    const invite = await page.getByLabel('Private link').inputValue();
    await page.getByText('Invite one watcher').click();
    const watch = await page.getByLabel('Watch link').inputValue();
    const guest = await browser.newPage({ viewport: { width: 390, height: 820 } });
    const tv = await browser.newPage();
    try {
        await guest.goto(invite);
        await guest.getByRole('button', { name: 'Join game' }).click();
        await tv.goto(watch);
        await tv.getByRole('button', { name: 'Watch' }).click();
        await expect(tv.getByText('Watching Sketch')).toBeVisible({ timeout: 30000 });
        await page.getByRole('button', { name: 'Start drawing' }).click({ timeout: 30000 });
        const secret = await page.getByTestId('prompt').innerText({ timeout: 15000 });
        await inspectPrivateView(tv, secret);
        await page.getByRole('button', { name: 'Row 1 column 1', exact: true }).press('Space');
        await page.keyboard.press('ArrowRight');
        const next = page.getByRole('button', { name: 'Row 1 column 2', exact: true });
        await expect(next).toBeFocused();
        await page.keyboard.press('Space');
        await expect(next).toHaveAttribute('aria-pressed', 'true');
        await page.route('**/api/games/rallar-party-sketch/default/*', (route) => route.abort(), { times: 1 });
        await expect(page.getByText(/Checking your seat/)).toBeVisible({ timeout: 15000 });
        await expect(page.getByTestId('prompt')).toHaveCount(0);
        await expect(next).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
        await page.getByRole('button', { name: 'Share drawing' }).click();
        await expect(guest.getByLabel('Your guess')).toBeVisible({ timeout: 15000 });
        await inspectPrivateView(guest, secret);
        await expect(tv.getByRole('img', { name: 'Shared drawing' })).toBeVisible({ timeout: 15000 });
        await guest.reload();
        await guest.getByLabel('Your guess').fill(secret, { timeout: 20000 });
        await guest.getByRole('button', { name: 'Guess', exact: true }).click();
        for (const peer of [page, guest, tv]) {
            await expect(peer.getByText('Solved · 1 point')).toBeVisible({ timeout: 15000 });
        }
        await inspectPrivateView(tv, secret);
        await expect(tv.getByTestId('prompt')).toHaveCount(0);
        await expect(tv.getByLabel('Your guess')).toHaveCount(0);
        await expect(page.getByText('Arena audience')).toHaveCount(0);
        await page.getByRole('link', { name: 'Exit game' }).click();
        await page.getByRole('link', { name: 'Trivia' }).click();
        await expect(page.getByRole('button', { name: 'Host Trivia' })).toBeVisible({ timeout: 25000 });
    }
    finally {
        await Promise.all([guest.close(), tv.close()]);
    }
});

async function inspectPrivateView(page: Page, secret: string) {
    const response = await page.waitForResponse((r) =>
        r.ok() && r.request().method() === 'GET' && r.url().includes('/api/games/rallar-party-sketch/')
    );
    const { view } = await response.json();
    expect(view.prompt).toBeNull();
    expect(JSON.stringify(view).includes(secret)).toBe(false);
    expect(Object.keys(view).sort()).toEqual(['prompt', 'ready', 'role', 'round']);
}
