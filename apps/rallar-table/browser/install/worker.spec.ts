import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { checkersTitle } from '../players.ts';

test('the development worker offers Retry when there is no production bundle', async ({ page, context }) => {
    await page.goto('/');
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state))
        .toBe('activated');
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: /offline/i })).toBeVisible();
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
});

async function startComputerGame(page: Page) {
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByText('Your turn')).toBeVisible();
}

test('failed registration leaves computer play available', async ({ page }) => {
    await page.addInitScript(() => {
        navigator.serviceWorker.register = async () => {
            document.body.dataset.worker = 'refused';
            throw new DOMException('Storage unavailable', 'SecurityError');
        };
    });
    await page.goto('/');
    await startComputerGame(page);
    await expect(page.locator('body')).toHaveAttribute('data-worker', 'refused');
});

test('a worker update waits while a game is in play', async ({ page }) => {
    await page.goto('/');
    await startComputerGame(page);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.evaluate(async () => {
        const worker = navigator.serviceWorker.controller;
        if (!worker) {
            throw new Error('No controlling worker');
        }
        const update = new URL(worker.scriptURL);
        update.searchParams.set('release', 'next');
        await navigator.serviceWorker.register(update, { scope: '/', type: 'module' });
    });
    await expect.poll(() =>
        page.evaluate(async () => {
            const registration = await navigator.serviceWorker.getRegistration();
            return registration?.waiting?.state;
        })
    ).toBe('installed');
    await page.getByRole('button', { name: /^c3 / }).click();
    await page.getByRole('button', { name: /^d4 / }).click();
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText('Your turn')).toBeVisible();
});
