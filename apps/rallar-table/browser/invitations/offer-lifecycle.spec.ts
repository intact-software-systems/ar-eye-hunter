import { expect, test, type Browser } from '@playwright/test';

import { startTable } from '../players.ts';

async function friends(browser: Browser) {
    test.setTimeout(95000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByRole('button', { name: 'Confirm resignation' }).click();
    await host.getByText('Remember opponent on this device').click();
    await host.getByLabel('Name on this device').fill('Riley');
    await host.getByRole('button', { name: 'Remember', exact: true }).click();
    await expect(host.getByText('Remembered Riley')).toBeVisible();
    for (const page of [guest, host]) {
        await page.getByRole('button', { name: 'Game library' }).click();
        await page.getByRole('button', { name: 'Play with friends' }).click();
    }
    return { host, guest };
}
test('A reloaded sender stops advertising the table', async ({ browser }) => {
    const { host, guest } = await friends(browser);
    const send = host.getByRole('button', { name: 'Invite Riley' });
    const accept = guest.getByRole('button', { name: 'Accept', exact: true });
    await send.click();
    await expect(accept).toBeVisible({ timeout: 15000 });
    await host.reload();
    await expect(accept).toBeHidden({ timeout: 20000 });
    await Promise.all([guest.close(), host.close()]);
});
test('A late cancellation honours a table accepted before the next status poll', async ({ browser }) => {
    const { host, guest } = await friends(browser);
    const send = host.getByRole('button', { name: 'Invite Riley' });
    const accept = guest.getByRole('button', { name: 'Accept', exact: true });
    await host.evaluate(() => {
        const original = WebSocket.prototype.send;
        WebSocket.prototype.send = function (frame) {
            if (
                new URL(this.url).pathname === '/table-offers' && typeof frame === 'string' &&
                JSON.parse(frame).kind === 'status'
            ) {
                document.body.dataset.delayed = 'true';
                return;
            }
            original.call(this, frame);
        };
    });
    await send.click();
    await expect(host.locator('body')).toHaveAttribute('data-delayed', 'true');
    await expect(accept).toBeVisible({ timeout: 15000 });
    await accept.click();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeVisible();
    await host.getByRole('button', { name: 'Cancel invitation' }).click();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Ready' }).click();
    }
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    await Promise.all([guest.close(), host.close()]);
});
