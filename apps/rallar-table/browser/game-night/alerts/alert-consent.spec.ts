import { expect, test } from '@playwright/test';

import {
    admit,
    copyInvitation,
    createGameNight
} from '../guest-lobby.ts';
import { prepareDevice } from './prepare-device.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const notify = 'Notify me when my table is ready';

test('denying table alerts preserves the guest queue and explicit seat choice', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await prepareDevice(page, 'denied');
    await admit(page, await copyInvitation(host), 'Bea');
    const consent = page.getByRole('button', { name: notify });
    await expect(consent).toBeEnabled();
    await expect(page.locator('body')).not.toHaveAttribute('data-prompted');
    await consent.click();
    await expect(page.locator('body')).toHaveAttribute('data-prompted', 'tap');
    await expect(page.getByText(/denied|declined|blocked/i)).toBeVisible();
    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await host.close();
});

test('the server confirms alert consent on retry and turning it off keeps the device subscription', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await prepareDevice(page, 'granted');
    await admit(page, await copyInvitation(host), 'Bea');
    let original = '';
    await page.route('**/event/requests/*', async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        original = response.url();
        await route.abort('failed');
    }, { times: 1 });
    await page.getByRole('button', { name: notify }).click();
    const disable = page.getByRole('button', { name: 'Turn off alerts' });
    await expect(page.getByRole('button', { name: 'Retry alerts' })).toBeEnabled();
    const recovered = page.waitForResponse('**/event/requests/*');
    await page.getByRole('button', { name: 'Retry alerts' }).click();
    const confirmation = await recovered;
    expect(confirmation.ok() && confirmation.url() === original).toBe(true);
    await expect(disable).toBeEnabled();
    await page.route('**/room-event-alerts/public-key', (route) => route.fulfill({ json: { publicKey: null } }));
    await page.reload();
    await expect(disable).toBeEnabled();
    const release = Promise.withResolvers<void>();
    await page.route('**/room-event-alerts/public-key', async (route) => {
        await release.promise;
        await route.abort();
    });
    try {
        const lookup = page.waitForRequest('**/room-event-alerts/public-key');
        await page.reload();
        await lookup;
        await expect(disable).toBeEnabled();
    }
    finally {
        release.resolve();
    }
    const withdrawn = page.waitForResponse('**/event/requests/*');
    await disable.click();
    const result = await withdrawn;
    expect(result.request().postDataJSON().action).toBe('disable-court-alerts');
    expect(result.ok()).toBe(true);
    await expect(page.getByText(/alerts.*off/i)).toBeVisible();
    expect(await page.evaluate(async () => !!await (await navigator.serviceWorker.ready).pushManager.getSubscription()))
        .toBe(true);
    await host.close();
});

test('a worker that never confirms alert support leaves the queue available', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await page.addInitScript(() => {
        ServiceWorker.prototype.postMessage = () => {};
    });
    await admit(page, await copyInvitation(host), 'Bea');
    await expect(page.getByText(/table alerts unavailable/i)).toBeVisible();
    await expect(page.getByRole('button', { name: notify })).toHaveCount(0);
    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await host.close();
});

test('recovering a queue request does not claim alert consent after a delayed permission decision', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await prepareDevice(page, 'granted');
    await admit(page, await copyInvitation(host), 'Bea');
    await page.evaluate(() => {
        const request = Notification.requestPermission;
        Notification.requestPermission = () =>
            new Promise((resolve) => {
                window.addEventListener('answer-permission', () => resolve(request()), { once: true });
            });
    });
    await page.getByRole('button', { name: notify }).click();
    await expect(page.getByText(/Saving alert settings/i)).toBeVisible();
    let interrupted = false;
    await page.route('**/event/requests/*', async (route) => {
        if (!interrupted || route.request().postDataJSON().action !== 'propose') {
            interrupted = true;
            await route.abort('failed');
        }
        else {
            await route.continue();
        }
    });
    await page.getByRole('button', { name: 'Play next' }).click();
    const retry = page.getByRole('button', { name: 'Retry joining the queue' });
    await expect(retry).toBeEnabled();
    await page.evaluate(() => window.dispatchEvent(new Event('answer-permission')));
    await expect(page.getByText(/Saving alert settings/i)).toBeHidden();
    await retry.click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(page.getByText(/Table alerts are on/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: notify })).toBeEnabled();
    await host.close();
});
